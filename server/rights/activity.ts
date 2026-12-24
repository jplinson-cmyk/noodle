import { activityTypeOf } from '../core/activities.ts'
import * as availability from '../core/availability.ts'
import { type Context, once } from '../core/context.ts'
import { type OwnDates, ownDates } from '../core/own-dates.ts'
import { time } from '../core/time.ts'
import type { Answer } from './answer.ts'
import * as course from './course.ts'
import { type ActivityRow, type CourseRow, findActivity, findCourse, hasEnded, isFuture, isPast, me } from './facts.ts'
import { canMark, canTeach, learnsIn, switchedRole } from './roles.ts'

/** 'missing' when the person may not know the activity exists, otherwise 'no'. A deleted parent is always 'missing'. */
export const refusal = async (ctx: Context, activity: ActivityRow): Promise<Answer> => {
  const seen = await view(ctx, activity)
  return seen === 'yes' ? 'no' : seen
}

const closed: Answer = { no: 'This is closed for new work.' }

export async function view(ctx: Context, activity: ActivityRow): Promise<Answer> {
  const parent = activity.deleted_at === null ? await findCourse(ctx, activity.course_id) : undefined
  if (!parent || ctx.user === null) return 'missing'
  const seen = await course.view(ctx, parent)
  if (seen !== 'yes' || (await canMark(ctx, parent))) return seen

  const state = await availability.state(ctx, activity, ctx.user.id)
  if (state === 'hidden') return 'missing'
  if (state === 'not_yet_open' && !activityTypeOf(activity).readsEarly) {
    const { opens_at } = await datesOf(ctx, activity, me(ctx))
    return { no: `This opens on ${await time.show(ctx, opens_at)}.` }
  }
  if (state === 'restricted') {
    const { reasons } = await availability.check(ctx, activity, ctx.user.id)
    return { no: `Not available unless: ${reasons.join(' ')}` }
  }
  return 'yes'
}

/** The dates of this activity for one person, with overrides and extensions. */
export const datesOf = (ctx: Context, activity: ActivityRow, userId: number): Promise<OwnDates> =>
  once(ctx, `dates ${activity.id} ${userId}`, async () => (await ownDates(ctx, { activityIds: [activity.id] }, [userId]))(activity, userId))

export const create = async (ctx: Context, parent: CourseRow): Promise<Answer> => ((await canTeach(ctx, parent)) ? 'yes' : course.refusal(ctx, parent))

const teaches = async (ctx: Context, activity: ActivityRow): Promise<Answer> => {
  const parent = await findCourse(ctx, activity.course_id)
  return parent && (await canTeach(ctx, parent)) ? 'yes' : refusal(ctx, activity)
}

export { teaches as delete, teaches as restore }

/** Includes the activity's questions. */
export const update = async (ctx: Context, activity: ActivityRow): Promise<Answer> => (activity.deleted_at === null ? teaches(ctx, activity) : 'missing')

export const nothingSaved: Answer = { no: 'You are trying out a role, so nothing is saved.' }

/** Submit work, start an attempt, post. Only learners do these. */
export async function participate(ctx: Context, activity: ActivityRow): Promise<Answer> {
  if (await triesRoleIn(ctx, activity.id)) return nothingSaved
  const seen = await view(ctx, activity)
  const parent = await findCourse(ctx, activity.course_id)
  if (seen !== 'yes' || !parent || !ctx.user) return seen
  return (await learnsIn(ctx, parent)) && (await availability.state(ctx, activity, ctx.user.id)) === 'open' ? 'yes' : closed
}

/** Start or go on with a quiz, by this student's own dates. Nobody trying out the student role leaves an attempt behind. */
export async function attempt(ctx: Context, activity: ActivityRow): Promise<Answer> {
  const seen = await view(ctx, activity)
  const parent = await findCourse(ctx, activity.course_id)
  if (seen !== 'yes' || !parent) return seen
  if (activity.type !== 'quiz' || !(await learnsIn(ctx, parent)) || hasEnded(parent) || (await switchedRole(ctx, parent)) !== null) return closed
  const dates = await datesOf(ctx, activity, me(ctx))
  return isFuture(dates.opens_at) || isPast(dates.closes_at) ? closed : 'yes'
}

/** The manual tick. */
export async function complete(ctx: Context, activity: ActivityRow): Promise<Answer> {
  if (await triesRoleIn(ctx, activity.id)) return nothingSaved
  const seen = await view(ctx, activity)
  const parent = await findCourse(ctx, activity.course_id)
  if (seen !== 'yes' || !parent) return seen
  return activity.completion_rule === 'manual' && (await learnsIn(ctx, parent)) ? 'yes' : 'no'
}

type Ask = (ctx: Context, activity: ActivityRow) => Promise<Answer>
const inside =
  (ask: Ask) =>
  async (ctx: Context, activityId: number): Promise<Answer> => {
    const activity = await findActivity(ctx, activityId)
    return activity ? ask(ctx, activity) : 'missing'
  }
/** The same questions for something inside an activity, by the id of the activity. */
export const within = {
  view: inside(view),
  update: inside(update),
  participate: inside(participate),
  attempt: inside(attempt),
  refusal: inside(refusal),
}

const inCourseOf =
  (ask: typeof canMark) =>
  async (ctx: Context, activityId: number): Promise<boolean> => {
    const activity = await findActivity(ctx, activityId)
    const parent = activity && (await findCourse(ctx, activity.course_id))
    return parent !== undefined && (await ask(ctx, parent))
  }
/** Whether the person is staff there. False when the activity or its course was deleted. */
export const marksIn = inCourseOf(canMark)
export const learnsWithin = inCourseOf(learnsIn)
export const triesRoleIn = inCourseOf(async (ctx, parent) => (await switchedRole(ctx, parent)) !== null)
