import { sql } from 'kysely'
import type { Context } from '../../core/context.ts'
import { inTransaction } from '../../core/context.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { type Forum, me, modeOf, type Place } from './forum.ts'

/**
 * Who is told about new posts. What a person chose for one discussion counts before what they chose for the forum, and
 * that before the mode of the forum.
 */

const readChoice = async (ctx: Context, activityId: number): Promise<boolean | undefined> =>
  (await ctx.db.selectFrom('forum_subscriptions').select('is_subscribed').where('activity_id', '=', activityId).where('user_id', '=', me(ctx)).executeTakeFirst())?.is_subscribed

export async function followsForum(ctx: Context, forum: Forum): Promise<boolean> {
  const mode = modeOf(forum)
  if (mode === 'forced' || mode === 'disabled') return mode === 'forced'
  return (await readChoice(ctx, forum.activity_id)) ?? mode === 'auto'
}

/** Which of these discussions of one forum the reader follows. */
export async function followed(ctx: Context, forum: Forum, discussionIds: number[]): Promise<Set<number>> {
  const mode = modeOf(forum)
  if (mode === 'forced' || mode === 'disabled') return new Set(mode === 'forced' ? discussionIds : [])
  const [whole, rows] = await Promise.all([
    followsForum(ctx, forum),
    ctx.db
      .selectFrom('discussion_subscriptions')
      .select(['discussion_id', 'is_subscribed'])
      .where('user_id', '=', me(ctx))
      .where('discussion_id', '=', oneOf(discussionIds))
      .execute(),
  ])
  const own = new Map(rows.map((row) => [row.discussion_id, row.is_subscribed]))
  return new Set(discussionIds.filter((id) => own.get(id) ?? whole))
}

/** A choice for the whole forum takes the place of earlier choices for its discussions. */
export async function chooseForum(ctx: Context, activityId: number, userId: number, on: boolean): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .deleteFrom('discussion_subscriptions')
      .where('user_id', '=', userId)
      .where('discussion_id', 'in', (eb) => eb.selectFrom('discussions').select('id').where('activity_id', '=', activityId))
      .execute()
    await ctx.db
      .insertInto('forum_subscriptions')
      .values({ activity_id: activityId, user_id: userId, is_subscribed: on, created_at: new Date(), updated_at: new Date() })
      .onConflict((row) => row.columns(['activity_id', 'user_id']).doUpdateSet({ is_subscribed: on, updated_at: new Date() }))
      .execute()
  })
}

export async function chooseDiscussion(ctx: Context, discussionId: number, userId: number, on: boolean): Promise<void> {
  await ctx.db
    .insertInto('discussion_subscriptions')
    .values({ discussion_id: discussionId, user_id: userId, is_subscribed: on, created_at: new Date(), updated_at: new Date() })
    .onConflict((row) => row.columns(['discussion_id', 'user_id']).doUpdateSet({ is_subscribed: on, updated_at: new Date() }))
    .execute()
}

/** Everyone who follows this discussion. Whether they may read a post is asked again just before a notice goes out. */
export async function audience(ctx: Context, { activity, forum }: Pick<Place, 'activity' | 'forum'>, discussionId: number): Promise<number[]> {
  const mode = modeOf(forum)
  if (mode === 'disabled') return []
  const enrolled = sql<boolean>`exists (select from enrolments where enrolments.user_id = users.id and enrolments.course_id = ${activity.course_id} and ${isCurrent()})`
  const follows =
    mode === 'forced'
      ? enrolled
      : sql<boolean>`coalesce(
          (select is_subscribed from discussion_subscriptions own where own.user_id = users.id and own.discussion_id = ${discussionId}),
          (select is_subscribed from forum_subscriptions own where own.user_id = users.id and own.activity_id = ${activity.id}),
          ${mode === 'auto'} and ${enrolled})`
  const people = await ctx.db.selectFrom('users').select('users.id').where('suspended_at', 'is', null).where('erased_at', 'is', null).where(follows).execute()
  return people.map((person) => person.id)
}
