import { z } from 'zod'
import { activityInput } from '../../../shared/course.ts'
import { type Activity, type Course, changeActivity, createActivity, findActivity } from '../../core/activities.ts'
import { forget, record, viewed } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { activity as activityRights, allow, course as courseRights } from '../../rights/index.ts'
import { activityFormPage } from './form.ts'
import { activityPage, coursePage } from './pages.ts'

const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const inActivity = z.object({ activityId: id })
const typeKey = z.string().max(100)

const courseOf = async (ctx: PersonContext, courseId: number): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).where('deleted_at', 'is', null).executeTakeFirst())

async function placeOf(ctx: PersonContext, activityId: number): Promise<{ activity: Activity; course: Course }> {
  const activity = await findActivity(ctx, activityId)
  return { activity, course: await courseOf(ctx, activity.course_id) }
}

export const contentRouter = router({
  course: person.input(inCourse).query(async ({ ctx, input }) => {
    const course = await courseOf(ctx, input.courseId)
    allow(await courseRights.view(ctx, course))
    return coursePage(ctx, course)
  }),

  /** The page around an activity. What the activity itself shows, its module answers. */
  activity: person.input(inActivity).query(async ({ ctx, input }) => {
    const { activity, course } = await placeOf(ctx, input.activityId)
    allow(await activityRights.view(ctx, activity))
    return activityPage(ctx, course, activity)
  }),

  /** Reading changes nothing, so the page says itself that somebody opened it. */
  view: person.input(inActivity).mutation(async ({ ctx, input }) => {
    const activity = await findActivity(ctx, input.activityId)
    allow(await activityRights.view(ctx, activity))
    await viewed(ctx, activity)
  }),

  tick: person.input(inActivity.extend({ done: z.boolean() })).mutation(async ({ ctx, input }) => {
    const activity = await findActivity(ctx, input.activityId)
    allow(await activityRights.complete(ctx, activity))
    await (input.done ? record(ctx, activity, ctx.user.id, 'manual') : forget(ctx, activity, ctx.user.id))
  }),

  newForm: person.input(inCourse.extend({ sectionId: id, type: typeKey })).query(async ({ ctx, input }) => {
    const course = await courseOf(ctx, input.courseId)
    allow(await activityRights.create(ctx, course))
    return activityFormPage(ctx, course, input)
  }),

  editForm: person.input(inActivity).query(async ({ ctx, input }) => {
    const { activity, course } = await placeOf(ctx, input.activityId)
    allow(await activityRights.update(ctx, activity))
    return activityFormPage(ctx, course, { activity })
  }),

  create: person.input(activityInput.extend({ courseId: id, type: typeKey })).mutation(async ({ ctx, input: { courseId, type, ...input } }) => {
    allow(await activityRights.create(ctx, await courseOf(ctx, courseId)))
    return { id: (await createActivity(ctx, courseId, type, input)).id }
  }),

  change: person.input(activityInput.extend({ activityId: id })).mutation(async ({ ctx, input: { activityId, ...input } }) => {
    const activity = await findActivity(ctx, activityId)
    allow(await activityRights.update(ctx, activity))
    return { id: (await changeActivity(ctx, activity, input)).id }
  }),
})
