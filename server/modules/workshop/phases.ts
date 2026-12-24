import { sql } from 'kysely'
import { allocationDefaults, type Phase } from '../../../shared/workshop.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { defineJob } from '../../core/jobs.ts'
import { isPast } from '../../rights/facts.ts'
import { allocateAtRandom } from './allocation.ts'
import { formReady, send, show } from './grading.ts'
import { changeWorkshop, criteriaOf, type Place, placeOf } from './workshop.ts'

/**
 * Any phase can follow any other. Grades go out when the workshop closes and are hidden again when it reopens.
 * Hold the workshop for a change first: of two people who press the same button, only the first one does the rest.
 */
export async function changePhase(ctx: Context, { activity, course, workshop }: Place, to: Phase, automatic = false): Promise<void> {
  const from = workshop.phase
  if (from === to) return
  await inTransaction(ctx, async (ctx) => {
    await changeWorkshop(ctx, activity.id, { phase: to })
    await audit(ctx, 'workshop.phase_changed', { subject: ['activity', activity.id], courseId: course.id, data: { old: from, new: to, automatic } })
    const place = { activity, course, workshop: { ...workshop, phase: to } }
    if (to === 'closed') await send(ctx, place)
    if (to === 'closed' || from === 'closed') await show(ctx, place, to === 'closed')
  })
}

/** After the submission deadline: allocate and move on, if staff asked for that. Each happens once. */
async function catchUp(ctx: Context, activityId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const place = await placeOf(ctx, activityId, 'change')
    const { activity, workshop } = place
    const plan = workshop.scheduled_allocation
    if (workshop.phase !== 'submission' || !isPast(activity.due_at)) return

    if (plan?.enabled && !plan.done_at) {
      const result = await allocateAtRandom(ctx, place, { ...allocationDefaults, ...plan })
      await changeWorkshop(ctx, activityId, { scheduled_allocation: JSON.stringify({ ...plan, done_at: new Date().toISOString(), result }) })
    }
    // Without a working form nobody could assess, so this waits until staff have finished it.
    if (workshop.auto_switch && formReady(workshop, await criteriaOf(ctx, activityId))) {
      // Used up, so staff can go back to the submission phase without being sent on again.
      await changeWorkshop(ctx, activityId, { auto_switch: false })
      await changePhase(ctx, place, 'assessment', true)
    }
  })
}

export const phasesJob = defineJob({
  name: 'workshop-phases',
  every: '*/5 * * * *',
  async run(ctx) {
    const due = await ctx.db
      .selectFrom('workshops')
      .innerJoin('activities', 'activities.id', 'workshops.activity_id')
      .innerJoin('courses', 'courses.id', 'activities.course_id')
      .select('activities.id')
      .where('workshops.phase', '=', 'submission')
      .where((eb) =>
        eb.or([
          eb('workshops.auto_switch', '=', true),
          sql<boolean>`(workshops.scheduled_allocation ->> 'enabled' = 'true' and workshops.scheduled_allocation ->> 'done_at' is null)`,
        ]),
      )
      .where('activities.due_at', '<=', new Date())
      .where('activities.deleted_at', 'is', null)
      .where('courses.deleted_at', 'is', null)
      .orderBy('activities.id')
      .execute()

    // One that fails must not hold up the others.
    const failed: unknown[] = []
    for (const { id } of due) await catchUp(ctx, id).catch((error) => failed.push(error))
    if (failed.length > 0) throw failed[0]
  },
})
