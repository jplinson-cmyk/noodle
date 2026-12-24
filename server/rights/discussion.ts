import type { Context } from '../core/context.ts'
import { groupMode, mine, visibleGroups } from '../core/groups.ts'
import { marksIn, participate, view as viewActivity, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { type ActivityRow, findActivity, findCourse, finder, isFuture, isPast, me, minutesAgo, type Row } from './facts.ts'

export type DiscussionRow = Row<
  'discussions',
  'id' | 'activity_id' | 'user_id' | 'group_id' | 'is_locked' | 'last_post_at' | 'unlocked_at' | 'display_from' | 'display_until' | 'deleted_at'
>

export const findForum = finder('forum', (ctx, ids) =>
  ctx.db
    .selectFrom('forums')
    .select(['activity_id as id', 'type', 'students_can_start', 'lock_after_days', 'rating_roles', 'rating_from', 'rating_to'])
    .where('activity_id', 'in', ids)
    .execute(),
)
type ForumRow = NonNullable<Awaited<ReturnType<typeof findForum>>>

/** Undefined for a deleted discussion. */
export const findDiscussion = finder('discussion', (ctx, ids) =>
  ctx.db
    .selectFrom('discussions')
    .select(['id', 'activity_id', 'user_id', 'group_id', 'is_locked', 'last_post_at', 'unlocked_at', 'display_from', 'display_until', 'deleted_at'])
    .where('id', 'in', ids)
    .where('deleted_at', 'is', null)
    .execute(),
)

/** The other types can keep new topics to staff and still take replies. */
export const isAnnouncements = (forum: Pick<ForumRow, 'type' | 'students_can_start'>): boolean => forum.type === 'general' && !forum.students_can_start

export const isShownNow = (discussion: Pick<DiscussionRow, 'display_from' | 'display_until'>): boolean => !isFuture(discussion.display_from) && !isPast(discussion.display_until)

/** Locked by hand, or quiet for longer than the forum allows. Reopening starts the quiet time again. */
export function isLocked(discussion: Pick<DiscussionRow, 'is_locked' | 'last_post_at' | 'unlocked_at'>, forum: Pick<ForumRow, 'lock_after_days'>): boolean {
  const { last_post_at, unlocked_at } = discussion
  const quietSince = unlocked_at !== null && unlocked_at > last_post_at ? unlocked_at : last_post_at
  return discussion.is_locked || (Boolean(forum.lock_after_days) && quietSince < minutesAgo((forum.lock_after_days ?? 0) * 24 * 60))
}

/** Outside its display dates or in another group, a discussion does not exist for a student. Its author still sees it. */
export async function view(ctx: Context, discussion: DiscussionRow): Promise<Answer> {
  const activity = discussion.deleted_at === null ? await findActivity(ctx, discussion.activity_id) : undefined
  if (!activity) return 'missing'
  const seen = await viewActivity(ctx, activity)
  if (seen !== 'yes') return seen
  const groups = discussion.group_id === null ? null : await visibleGroups(ctx, activity)
  return knownIf(
    (groups === null || groups.some((group) => group.id === discussion.group_id)) &&
      (isShownNow(discussion) || discussion.user_id === me(ctx) || (await marksIn(ctx, activity.id))),
  )
}

export async function create(ctx: Context, activity: ActivityRow): Promise<Answer> {
  const [forum, staff] = await Promise.all([findForum(ctx, activity.id), marksIn(ctx, activity.id)])
  if (!forum || (!staff && (!forum.students_can_start || forum.type === 'qanda'))) return within.refusal(ctx, activity.id)

  const allowed = await (staff ? viewActivity : participate)(ctx, activity)
  if (allowed !== 'yes') return allowed
  if (forum.type === 'single' && (await hasDiscussion(ctx, activity.id))) return { no: 'This forum has one discussion. Reply to it instead.' }
  if (forum.type === 'eachuser' && (await hasDiscussion(ctx, activity.id, me(ctx)))) return { no: 'You have already started your discussion here.' }
  const course = await findCourse(ctx, activity.course_id)
  if (!staff && course && groupMode(activity, course) !== 'none' && (await mine(ctx, activity, me(ctx))).length === 0) {
    return { no: 'You are not in a group, so you can read but not start a discussion.' }
  }
  return 'yes'
}

const hasDiscussion = async (ctx: Context, activityId: number, userId?: number): Promise<boolean> => {
  let query = ctx.db.selectFrom('discussions').select('id').where('activity_id', '=', activityId).where('deleted_at', 'is', null).limit(1)
  if (userId !== undefined) query = query.where('user_id', '=', userId)
  return (await query.executeTakeFirst()) !== undefined
}

export async function reply(ctx: Context, discussion: DiscussionRow): Promise<Answer> {
  const seen = await view(ctx, discussion)
  if (seen !== 'yes' || (await marksIn(ctx, discussion.activity_id))) return seen
  const [activity, forum] = await Promise.all([findActivity(ctx, discussion.activity_id), findForum(ctx, discussion.activity_id)])
  if (!activity || !forum || isLocked(discussion, forum) || isAnnouncements(forum)) return 'no'
  // In visible groups people read the other groups but write only in their own.
  const ownGroup = discussion.group_id === null || (await mine(ctx, activity, me(ctx))).some((group) => group.id === discussion.group_id)
  return ownGroup ? participate(ctx, activity) : 'no'
}

/** Pin, lock, move and delete. */
export async function moderate(ctx: Context, discussion: DiscussionRow): Promise<Answer> {
  const seen = await view(ctx, discussion)
  return seen !== 'yes' || (await marksIn(ctx, discussion.activity_id)) ? seen : 'no'
}
