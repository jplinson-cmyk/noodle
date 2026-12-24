import { type Expression, type Selectable, type SqlBool, sql } from 'kysely'
import type { SubscriptionMode } from '../../../shared/forums.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { findColumn, type GradeItem } from '../../core/gradebook.ts'
import { visibleGroups } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { isAnnouncements } from '../../rights/discussion.ts'
import { minutesAgo } from '../../rights/facts.ts'
import { allow, activity as rights } from '../../rights/index.ts'
import { editMinutes } from '../../rights/post.ts'

export type Forum = Selectable<DB['forums']>
export type Discussion = Selectable<DB['discussions']>
export type Post = Selectable<DB['posts']>

/** A forum as one person sees it. staff: teachers, assistants and site managers, who see everything in it. */
export type Place = { activity: Activity; forum: Forum; staff: boolean }

export const me = (ctx: Context): number => ctx.user?.id ?? 0
const yes = sql<SqlBool>`true`

export const readForum = (ctx: Context, activityId: number): Promise<Forum | undefined> =>
  ctx.db.selectFrom('forums').selectAll().where('activity_id', '=', activityId).executeTakeFirst()

/** Without asking for a right. */
export const placeOf = async (ctx: Context, activity: Activity): Promise<Place> => ({
  activity,
  forum: found(await readForum(ctx, activity.id)),
  staff: await rights.marksIn(ctx, activity.id),
})

/** 404 when it is no forum, or when the reader may not know about it. */
export async function openForum(ctx: Context, activityId: number): Promise<Place> {
  const activity = await findActivity(ctx, activityId)
  allow(await rights.view(ctx, activity))
  return placeOf(ctx, activity)
}

/** Everyone in the course follows its announcements. */
export const modeOf = (forum: Forum): SubscriptionMode => (isAnnouncements(forum) ? 'forced' : (forum.subscription_mode as SubscriptionMode))
export const canChoose = (forum: Forum): boolean => ['optional', 'auto'].includes(modeOf(forum))

/** Whether one mark is given for the whole forum, and what kind. A forum with ratings has a mark, too, but nobody types it. */
export function gradeTypeOf(forum: Forum, column: Pick<GradeItem, 'type' | 'deleted_at'> | null): 'none' | 'value' | 'scale' {
  if (forum.rating_roles !== 'none') return 'none'
  if (forum.grade_max !== null) return 'value'
  return column?.type === 'scale' && column.deleted_at === null ? 'scale' : 'none'
}
export const readGradeType = async (ctx: Context, forum: Forum) => gradeTypeOf(forum, await findColumn(ctx, forum.activity_id))

/* The rules of rights/discussion.ts and rights/post.ts for a whole list, so that no row asks on its own. */

/** For .where() on 'discussions': those of this forum that are there for the reader. */
export async function listed(ctx: Context, { activity, staff }: Place): Promise<Expression<SqlBool>> {
  const groups = await visibleGroups(ctx, activity)
  const now = new Date()
  const inGroup = groups === null ? yes : sql<SqlBool>`(discussions.group_id is null or discussions.group_id = ${oneOf(groups.map((group) => group.id))})`
  const shownNow = sql<SqlBool>`(discussions.user_id = ${me(ctx)} or (
    (discussions.display_from is null or discussions.display_from <= ${now}) and (discussions.display_until is null or discussions.display_until > ${now})))`
  return sql<SqlBool>`(discussions.activity_id = ${activity.id} and discussions.deleted_at is null and ${inGroup} and ${staff ? yes : shownNow})`
}

/** For .where() on 'posts' of a listed discussion. A removed post passes: the page says that it was there. */
export async function readable(ctx: Context, { forum, staff }: Place): Promise<Expression<SqlBool>> {
  if (staff) return yes
  const user = me(ctx)
  const open = sql<SqlBool>`(posts.private_to_user_id is null or posts.private_to_user_id = ${user} or posts.user_id = ${user})`
  if (forum.type !== 'qanda') return open
  // Answers of others open once the reader's own can no longer change.
  return sql<SqlBool>`(${open} and (posts.parent_id is null or posts.user_id = ${user} or posts.private_to_user_id = ${user} or exists (
    select from posts own where own.discussion_id = posts.discussion_id and own.user_id = ${user} and own.parent_id is not null
      and own.deleted_at is null and own.created_at <= ${minutesAgo(await editMinutes(ctx))})))`
}

/** "Re: ..." for a reply without a subject of its own. */
export const headingOf = (post: Pick<Post, 'subject' | 'parent_id'>, title: string): string => post.subject ?? (post.parent_id === null ? title : `Re: ${title}`)
