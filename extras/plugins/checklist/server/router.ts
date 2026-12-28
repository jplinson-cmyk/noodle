import { type Activity, findActivity } from '../../../../server/core/activities.ts'
import type { Context, PersonContext } from '../../../../server/core/context.ts'
import { found, missing } from '../../../../server/core/errors.ts'
import { person, router } from '../../../../server/core/trpc.ts'
import { allow, course as courseRights, learnsIn, activity as rights } from '../../../../server/rights/index.ts'
import { formInput, ofList, ofStudent, overviewInput, tickForm, tickForStudentForm } from '../shared/checklist.ts'
import { settle, tick, tickedItems } from './checklists.ts'
import { courseOf, isStudentHere, listOf, readList, readOverview } from './lists.ts'
import { linkable } from './type.ts'

const listIn = async (ctx: Context, id: number): Promise<Activity> => {
  const activity = await findActivity(ctx, id)
  return activity.type === 'checklist' ? activity : missing()
}

/** One that the person may read. */
async function readable(ctx: PersonContext, id: number): Promise<Activity> {
  const activity = await listIn(ctx, id)
  allow(await rights.view(ctx, activity))
  return activity
}

/** One of which the person may see how far everybody is. */
export async function reportable(ctx: PersonContext, id: number): Promise<Activity> {
  const activity = await readable(ctx, id)
  allow(await courseRights.viewReports(ctx, await courseOf(ctx, activity)))
  return activity
}

/** One student of the list that this member of staff may see. */
async function studentOf(ctx: PersonContext, { activityId, userId }: { activityId: number; userId: number }) {
  const activity = await reportable(ctx, activityId)
  return { activity, student: found(await isStudentHere(ctx, activity, userId)) }
}

export const checklistRouter = router({
  show: person.input(ofList).query(async ({ ctx, input }) => readList(ctx, await readable(ctx, input.activityId))),

  /** Brings the completion of whoever asks in line with their list. */
  settle: person.input(ofList).mutation(async ({ ctx, input }) => {
    const activity = await readable(ctx, input.activityId)
    if (await learnsIn(ctx, await courseOf(ctx, activity))) await settle(ctx, activity, [ctx.user.id])
  }),

  tick: person.input(tickForm).mutation(async ({ ctx, input: { activityId, itemId, on } }) => {
    const activity = await listIn(ctx, activityId)
    allow(await rights.participate(ctx, activity))
    await tick(ctx, activity, { itemId, userId: ctx.user.id, on, by: 'by_student' })
  }),

  overview: person.input(overviewInput).query(async ({ ctx, input: { activityId, group, page } }) => readOverview(ctx, await reportable(ctx, activityId), group, page)),

  student: person.input(ofStudent).query(async ({ ctx, input }) => {
    const { activity, student } = await studentOf(ctx, input)
    return { name: student.name, ...(await listOf(ctx, activity, student.id, 'staff', 'by_teacher')) }
  }),

  tickForStudent: person.input(tickForStudentForm).mutation(async ({ ctx, input }) => {
    const { activity, student } = await studentOf(ctx, input)
    await tick(ctx, activity, { itemId: input.itemId, userId: student.id, on: input.on, by: 'by_teacher' })
  }),

  /** What the settings form needs besides the settings. */
  form: person.input(formInput).query(async ({ ctx, input: { courseId, activityId } }) => {
    if (activityId === null) {
      allow(await rights.create(ctx, await courseOf(ctx, { course_id: courseId })))
      return { linkable: await linkable(ctx, courseId, null), ticked: [] }
    }
    const activity = await listIn(ctx, activityId)
    allow(await rights.update(ctx, activity))
    return { linkable: await linkable(ctx, activity.course_id, activity.id), ticked: await tickedItems(ctx, activity.id) }
  }),
})
/** For apiOf<Api>() in web/. */
export type Api = typeof checklistRouter
