import type { Context } from '../core/context.ts'
import { reaches as groupReaches, visibleGroups } from '../core/groups.ts'
import { datesOf, learnsWithin, marksIn, triesRoleIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { findActivity, findCourse, finder, hasEnded, isFuture, isInGroup, isPast, me, type Row } from './facts.ts'

export type SubmissionRow = Row<'submissions', 'activity_id' | 'user_id' | 'group_id' | 'status' | 'locked' | 'workflow_state'>

const findAssignment = finder('assignment', (ctx, ids) =>
  ctx.db.selectFrom('assignments').select(['activity_id as id', 'require_submit', 'blind', 'revealed_at', 'workflow']).where('activity_id', 'in', ids).execute(),
)

/** Their own work, or that of a group they are in. */
export const isMine = async (ctx: Context, submission: Pick<SubmissionRow, 'user_id' | 'group_id'>): Promise<boolean> =>
  submission.group_id === null ? submission.user_id === me(ctx) : isInGroup(ctx, me(ctx), submission.group_id)

/** A draft, or handed in where students need not say that it is final. */
export async function isEditable(ctx: Context, submission: SubmissionRow): Promise<boolean> {
  if (submission.locked) return false
  return submission.status === 'draft' || (submission.status === 'submitted' && (await findAssignment(ctx, submission.activity_id))?.require_submit === false)
}

/** Whether nothing keeps the mark from the student: hidden names, or a marking workflow that is not at "released". */
export async function markIsFree(ctx: Context, submission: Pick<SubmissionRow, 'activity_id' | 'workflow_state'>): Promise<boolean> {
  const assignment = await findAssignment(ctx, submission.activity_id)
  if (!assignment || (assignment.blind && assignment.revealed_at === null)) return false
  return !assignment.workflow || submission.workflow_state === 'released'
}

const owns = async (ctx: Context, submission: SubmissionRow): Promise<boolean> => (await isMine(ctx, submission)) && (await learnsWithin(ctx, submission.activity_id))

async function reaches(ctx: Context, submission: SubmissionRow): Promise<boolean> {
  const activity = await findActivity(ctx, submission.activity_id)
  if (!activity) return false
  if (submission.group_id === null) return groupReaches(ctx, activity, submission.user_id)
  const groups = await visibleGroups(ctx, activity)
  return groups === null || groups.some((group) => group.id === submission.group_id)
}

/** A draft is private to its writer until it is submitted. */
export async function view(ctx: Context, submission: SubmissionRow): Promise<Answer> {
  const seen = await within.view(ctx, submission.activity_id)
  if (seen !== 'yes') return seen
  const marker = submission.status !== 'draft' && (await marksIn(ctx, submission.activity_id)) && (await reaches(ctx, submission))
  return knownIf(marker || (await owns(ctx, submission)))
}

export const update = async (ctx: Context, submission: SubmissionRow): Promise<Answer> =>
  (await isEditable(ctx, submission)) && (await owns(ctx, submission)) ? takesWork(ctx, submission.activity_id) : within.refusal(ctx, submission.activity_id)
export { update as submit }

/** Nobody marks themselves, or work outside the groups they may see. */
export const mark = async (ctx: Context, submission: SubmissionRow): Promise<Answer> =>
  submission.user_id !== me(ctx) && (await marksIn(ctx, submission.activity_id)) && !(await owns(ctx, submission)) && (await reaches(ctx, submission))
    ? 'yes'
    : within.refusal(ctx, submission.activity_id)
export { mark as extend, mark as reopen }

/** By this student's own dates: an override or an extension can differ from what the activity says. */
async function takesWork(ctx: Context, activityId: number): Promise<Answer> {
  const seen = await within.view(ctx, activityId)
  const activity = await findActivity(ctx, activityId)
  const course = activity && (await findCourse(ctx, activity.course_id))
  if (seen !== 'yes' || !course) return seen
  const dates = await datesOf(ctx, activity, me(ctx))
  const isClosed = isPast(dates.closes_at) && !isFuture(dates.extended_until)
  // Nobody trying out the student role leaves work behind.
  return hasEnded(course) || isFuture(dates.opens_at) || isClosed || (await triesRoleIn(ctx, activityId)) ? { no: 'This is closed for new work.' } : 'yes'
}
