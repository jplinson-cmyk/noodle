import { sql } from 'kysely'
import type { Aggregate } from '../../../shared/forums.ts'
import { round } from '../../../shared/grades.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { findColumn, hold, itemFor, type Rescore, record } from '../../core/gradebook.ts'
import { oneOf, standings } from '../../core/standing.ts'
import { grade as gradeRights, isYes } from '../../rights/index.ts'
import { type Forum, me, type Place, readForum } from './forum.ts'

/** Marks people give to single posts. Together they are the author's mark for the forum. */

const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0)

export function aggregate(forum: Pick<Forum, 'rating_aggregate' | 'rating_max'>, ratings: number[]): number | null {
  if (ratings.length === 0) return null
  const mark = {
    count: () => ratings.length,
    maximum: () => Math.max(...ratings),
    minimum: () => Math.min(...ratings),
    sum: () => sum(ratings),
    average: () => sum(ratings) / ratings.length,
  }[forum.rating_aggregate as Aggregate]()
  return Math.min(forum.rating_max, round(mark, 2))
}

/** Null takes the rating back. Ask rights.post.rate first. */
export async function rate(ctx: Context, place: Place, post: { id: number; user_id: number }, rating: number | null): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    if (rating === null) await ctx.db.deleteFrom('post_ratings').where('post_id', '=', post.id).where('user_id', '=', me(ctx)).execute()
    else {
      await ctx.db
        .insertInto('post_ratings')
        .values({ post_id: post.id, user_id: me(ctx), rating, created_at: new Date(), updated_at: new Date() })
        .onConflict((row) => row.columns(['post_id', 'user_id']).doUpdateSet({ rating, updated_at: new Date() }))
        .execute()
    }
    await recount(ctx, place, [post.user_id])
  })
}

/** Works out the marks of these authors again. Inside a transaction. */
export async function recount(ctx: Context, { activity, forum }: Pick<Place, 'activity' | 'forum'>, authorIds: number[]): Promise<void> {
  if (forum.rating_roles === 'none' || authorIds.length === 0) return
  const standing = await standings(ctx, [activity.course_id], authorIds)
  const students = authorIds.filter((id) => standing(activity.course_id, id).learns)
  const item = await itemFor(ctx, activity)
  // Somebody can make another kind of column of it in the gradebook.
  if (students.length === 0 || item.type !== 'value') return

  // Two people who rate at the same moment wait for each other here, so the second one counts both ratings.
  await hold(ctx, [item.id])
  const [ratings, grades] = await Promise.all([
    ctx.db
      .selectFrom('post_ratings')
      .innerJoin('posts', 'posts.id', 'post_ratings.post_id')
      .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
      .select(['posts.user_id', sql<number[]>`json_agg(post_ratings.rating)`.as('ratings')])
      .where('discussions.activity_id', '=', activity.id)
      .where('discussions.deleted_at', 'is', null)
      .where('posts.deleted_at', 'is', null)
      .where('posts.user_id', '=', oneOf(students))
      .groupBy('posts.user_id')
      .execute(),
    ctx.db.selectFrom('grades').select('user_id').where('grade_item_id', '=', item.id).where('user_id', '=', oneOf(students)).execute(),
  ])
  const given = new Map(ratings.map((row) => [row.user_id, row.ratings]))
  const marked = new Set(grades.map((grade) => grade.user_id))

  for (const id of students) {
    const mark = aggregate(forum, given.get(id) ?? [])
    if (mark !== null || marked.has(id)) await record(ctx, item, id, mark === null ? null : Math.min(item.max_points, Math.max(item.min_points, mark)))
  }
}

/** For everyone who wrote here, or for one person. Inside a transaction. */
export const rescore: Rescore = async (ctx, activity, userId) => {
  const forum = await readForum(ctx, activity.id)
  if (!forum || forum.rating_roles === 'none') return
  const authors =
    userId === undefined
      ? await ctx.db
          .selectFrom('posts')
          .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
          .select('posts.user_id')
          .distinct()
          .where('discussions.activity_id', '=', activity.id)
          .execute()
      : [{ user_id: userId }]
  await recount(
    ctx,
    { activity, forum },
    authors.map((author) => author.user_id),
  )
}

/** Whether the reader may see the ratings of their own posts: not while the mark they make is hidden. */
export async function shownToAuthor(ctx: Context, forum: Forum): Promise<boolean> {
  const item = await findColumn(ctx, forum.activity_id)
  if (!item) return true
  const own = await ctx.db.selectFrom('grades').select('is_hidden').where('grade_item_id', '=', item.id).where('user_id', '=', me(ctx)).executeTakeFirst()
  return isYes(await gradeRights.view(ctx, { grade_item_id: item.id, user_id: me(ctx), is_hidden: own?.is_hidden ?? false }))
}
