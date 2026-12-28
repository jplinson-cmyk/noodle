import { z } from 'zod'
import { activityInput } from '../../../shared/course.ts'
import { activityType, changeActivity, createActivity, findActivity } from '../../core/activities.ts'
import { forget, record, viewed } from '../../core/completion.ts'
import { conflict } from '../../core/errors.ts'
import { preferences } from '../../core/preferences.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { activity as activityRights, allow, course as courseRights, isYes, learnsIn } from '../../rights/index.ts'
import { courseOf, courseToChange, placeOf } from './find.ts'
import { activityFormPage } from './form.ts'
import { outlineProcedures } from './outline.ts'
import { activityPage, collapsedIn, courseIndex, coursePage, editingTools, starredTypes } from './pages.ts'

const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const inActivity = z.object({ activityId: id })
const typeKey = z.string().max(100)

export const contentRouter = router({
  course: person.input(inCourse).query(async ({ ctx, input }) => {
    const course = await courseOf(ctx, input.courseId)
    allow(await courseRights.view(ctx, course))
    return coursePage(ctx, course)
  }),

  /** Somebody who may not read this course but may join it. The same answer for a course that is not there. */
  canJoin: person.input(inCourse).query(async ({ ctx, input }) => {
    const course = await findCourse(ctx, input.courseId)
    return course !== undefined && !(await learnsIn(ctx, course)) && !isYes(await courseRights.view(ctx, course)) && isYes(await courseRights.seeInCatalogue(ctx, course))
  }),

  index: person.input(inCourse).query(async ({ ctx, input }) => {
    const course = await courseOf(ctx, input.courseId)
    allow(await courseRights.view(ctx, course))
    return courseIndex(ctx, course)
  }),

  /** The sections, and insides of subsections, that this person closed. */
  collapse: person.input(inCourse.extend({ ids: z.array(id).max(1000) })).mutation(async ({ ctx, input }) => {
    const course = await courseOf(ctx, input.courseId)
    allow(await courseRights.view(ctx, course))
    const own = await ctx.db.selectFrom('sections').select('id').where('course_id', '=', course.id).orderBy('id').execute()
    await preferences.set(
      ctx,
      ctx.user.id,
      collapsedIn(course.id),
      own.map((section) => section.id).filter((id) => input.ids.includes(id)),
    )
  }),

  /** What can be added to the course and what can come back. */
  tools: person.input(inCourse).query(async ({ ctx, input }) => editingTools(ctx, await courseToChange(ctx, input.courseId))),

  star: person.input(z.object({ type: typeKey, on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const { key } = activityType(input.type)
    const others = (await preferences.get<string[]>(ctx, ctx.user.id, starredTypes, [])).filter((other) => other !== key)
    await preferences.set(ctx, ctx.user.id, starredTypes, input.on ? [...others, key] : others)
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
    if (input.done) return record(ctx, activity, ctx.user.id, 'manual')
    await forget(ctx, activity, ctx.user.id)
    const still = await ctx.db.selectFrom('activity_completions').select('id').where('activity_id', '=', activity.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
    if (still) conflict('Your teacher marked this as done, so only they can change it.')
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

  ...outlineProcedures,
})
