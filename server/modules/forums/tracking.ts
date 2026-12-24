import { sql } from 'kysely'
import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import { minutesAgo } from '../../rights/facts.ts'
import { activity as rights } from '../../rights/index.ts'
import { type Forum, listed, me, type Place, readable } from './forum.ts'

/** Which posts are new for a person. A post older than this is never new, so the marks of what people read can go after that time. */
const days = 14
const oldest = () => minutesAgo(days * 24 * 60)

/** Whether the reader can choose here to have new posts pointed out. */
export const isOffered = async (ctx: Context, forum: Forum): Promise<boolean> => forum.read_tracking !== 'off' && (await preferences.get(ctx, me(ctx), 'forum_track_read', true))

const untracked = (ctx: Context) => preferences.get<number[]>(ctx, me(ctx), 'forum_untracked', [])

export const isOn = async (ctx: Context, forum: Forum): Promise<boolean> => (await isOffered(ctx, forum)) && !(await untracked(ctx)).includes(forum.activity_id)

export async function choose(ctx: Context, activityId: number, on: boolean): Promise<void> {
  const others = (await untracked(ctx)).filter((id) => id !== activityId)
  await preferences.set(ctx, me(ctx), 'forum_untracked', on ? others : [...others, activityId])
}

const newPosts = (ctx: Context) =>
  ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .where('posts.deleted_at', 'is', null)
    .where('posts.user_id', '!=', me(ctx))
    .where('posts.created_at', '>=', oldest())
    .where(sql<boolean>`not exists (select from post_reads where post_reads.post_id = posts.id and post_reads.user_id = ${me(ctx)})`)

/** The number of new posts for each discussion that has any. */
export async function unread(ctx: Context, place: Place): Promise<Map<number, number>> {
  if (!(await isOn(ctx, place.forum))) return new Map()
  const rows = await newPosts(ctx)
    .where(await listed(ctx, place))
    .where(await readable(ctx, place))
    .select(['posts.discussion_id', sql<number>`count(*)`.as('number')])
    .groupBy('posts.discussion_id')
    .execute()
  return new Map(rows.map((row) => [row.discussion_id, row.number]))
}

/** For the course page: the number of new posts by activity, for these activities that the reader sees. Those that are no forum or have nothing new are left out. */
export async function unreadIn(ctx: Context, activities: Activity[]): Promise<Map<number, number>> {
  const ids = activities.filter((activity) => activity.type === 'forum').map((activity) => activity.id)
  const forums = new Map((await ctx.db.selectFrom('forums').selectAll().where('activity_id', '=', oneOf(ids)).execute()).map((forum) => [forum.activity_id, forum]))
  const theirs = []
  for (const activity of activities) {
    const forum = forums.get(activity.id)
    if (!forum || !(await isOn(ctx, forum))) continue
    const place: Place = { activity, forum, staff: await rights.marksIn(ctx, activity.id) }
    theirs.push(sql<boolean>`(${await listed(ctx, place)} and ${await readable(ctx, place)})`)
  }
  if (theirs.length === 0) return new Map()

  const rows = await newPosts(ctx)
    .where(sql<boolean>`(${sql.join(theirs, sql` or `)})`)
    .select(['discussions.activity_id', sql<number>`count(*)`.as('number')])
    .groupBy('discussions.activity_id')
    .execute()
  return new Map(rows.map((row) => [row.activity_id, row.number]))
}

/** Which of these posts are new to the reader. Leaves the marks alone: markRead() sets them once the page has shown the posts. */
export async function newAmong(ctx: Context, forum: Forum, postIds: number[]): Promise<Set<number>> {
  if (!(await isOn(ctx, forum))) return new Set()
  const rows = await newPosts(ctx).where('posts.id', '=', oneOf(postIds)).select('posts.id').execute()
  return new Set(rows.map((row) => row.id))
}

/** All of the forum, one discussion, or only some posts of it. Takes what the reader may read, whatever was asked. */
export async function markRead(ctx: Context, place: Place, { discussionId, postIds }: { discussionId?: number; postIds?: number[] } = {}): Promise<void> {
  if (!(await isOn(ctx, place.forum))) return
  let posts = newPosts(ctx)
    .where(await listed(ctx, place))
    .where(await readable(ctx, place))
  if (discussionId !== undefined) posts = posts.where('posts.discussion_id', '=', discussionId)
  if (postIds) posts = posts.where('posts.id', '=', oneOf(postIds))
  const now = new Date()
  await ctx.db
    .insertInto('post_reads')
    .columns(['post_id', 'user_id', 'created_at'])
    .expression(posts.select(['posts.id', sql<number>`${me(ctx)}::bigint`.as('user_id'), sql<Date>`${now}::timestamp`.as('created_at')]))
    .onConflict((row) => row.doNothing())
    .execute()
}

export const prune = async (ctx: Context): Promise<void> => void (await ctx.db.deleteFrom('post_reads').where('created_at', '<', oldest()).execute())
