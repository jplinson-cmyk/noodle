import { type Expression, type SqlBool, sql } from 'kysely'
import { findActivity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { listed, placeOf, readable } from './forum.ts'

/** What one person wrote, for the copy of their own data. */
export const ownPosts = (ctx: Context, userId: number) =>
  ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .select(['discussions.title as discussion', 'posts.created_at as written_at', 'posts.body as text'])
    .where('posts.user_id', '=', userId)
    .where('posts.deleted_at', 'is', null)
    .orderBy('posts.id')
    .execute()

export type PostsOfPerson = { userId: number; courseIds: number[]; onlyStarted: boolean; page: number; perPage: number }

/** For the page with the posts of a person: only those that the reader may read, the newest first. courseIds: the courses that both are in. */
export async function postsOf(ctx: Context, { userId, courseIds, onlyStarted, page, perPage }: PostsOfPerson) {
  let theirs = ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .innerJoin('activities', 'activities.id', 'discussions.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .where('posts.user_id', '=', userId)
    .where('courses.id', '=', oneOf(courseIds))
    .where('posts.deleted_at', 'is', null)
    .where('discussions.deleted_at', 'is', null)
    .where('activities.deleted_at', 'is', null)
  if (onlyStarted) theirs = theirs.where('posts.parent_id', 'is', null)

  // shortcut: asks for every forum the person wrote in. Fine for the tens that one person has.
  const forums = await theirs.select('activities.id').distinct().execute()
  const allowed: { shown: Expression<SqlBool>; may: Expression<SqlBool> }[] = []
  for (const { id } of forums) {
    const activity = await findActivity(ctx, id)
    if (!isYes(await rights.view(ctx, activity))) continue
    const place = await placeOf(ctx, activity)
    allowed.push({ shown: await listed(ctx, place), may: await readable(ctx, place) })
  }
  if (allowed.length === 0) return { total: 0, posts: [] }

  const seen = theirs.where((eb) => eb.or(allowed.map(({ shown, may }) => eb.and([shown, may]))))
  const { total } = await seen.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const posts = await seen
    .select(['posts.id', 'posts.discussion_id', 'posts.body', 'posts.created_at', 'discussions.title', 'activities.title as forum', 'courses.title as course'])
    .orderBy('posts.created_at', 'desc')
    .orderBy('posts.id', 'desc')
    .limit(perPage)
    .offset((page - 1) * perPage)
    .execute()
  return { total, posts }
}
