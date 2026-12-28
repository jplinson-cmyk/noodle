import { sql } from 'kysely'
import { attachmentLimit } from '../../../shared/forums.ts'
import { renderMarkdown } from '../../../shared/markdown.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { groupMode, groupsIn } from '../../core/groups.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import { minutesAgo } from '../../rights/facts.ts'
import { canChoose, type Discussion, type Forum, type Place, type Post } from './forum.ts'
import { tellAbout } from './notices.ts'
import { recount as recountRatings } from './ratings.ts'
import { chooseDiscussion } from './subscriptions.ts'

/** The only writer of discussions and posts. Callers ask for the right first. */

export const words = (body: string): number =>
  renderMarkdown(body)
    .replace(/<[^>]*>/g, '')
    .match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0

type Posting = {
  uploads?: string[]
  /** Left out: what the author chose in the forum preferences. */
  subscribe?: boolean
  /** Emails go out at once, not after the time in which the author can still change the post. */
  mail_now?: boolean
}
type Starting = Posting & Partial<Pick<Discussion, 'is_pinned' | 'display_from' | 'display_until' | 'group_id'>>

export async function start(ctx: Context, place: Place, authorId: number, title: string, body: string, options: Starting = {}): Promise<Discussion> {
  const { is_pinned = false, display_from = null, display_until = null, group_id = null } = options

  return inTransaction(ctx, async (ctx) => {
    await refuseWhenBlocked(ctx, place, authorId)
    if (place.forum.type === 'eachuser' && (await theirDiscussion(ctx, place.activity.id, authorId))) refuse('You have already started your discussion here.')
    const now = new Date()
    const discussion = await ctx.db
      .insertInto('discussions')
      .values({
        activity_id: place.activity.id,
        user_id: authorId,
        title,
        is_pinned,
        display_from,
        display_until,
        group_id,
        last_post_at: now,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow()
    const post = await addPost(ctx, place, { discussion_id: discussion.id, user_id: authorId, body }, options)
    await afterPosting(ctx, place, discussion, authorId, options)
    await tellAbout(ctx, place, discussion, post, options)
    return discussion
  })
}

/** Without a parent the reply is to the opening post. A private one is for the author of the parent only. */
export async function reply(
  ctx: Context,
  place: Place,
  discussion: Discussion,
  authorId: number,
  body: string,
  options: Posting & { parent?: Post | null; subject?: string | null; privately?: boolean } = {},
): Promise<Post> {
  const parent = options.parent ?? (await openingOf(ctx, discussion.id))

  return inTransaction(ctx, async (ctx) => {
    await refuseWhenBlocked(ctx, place, authorId)
    const post = await addPost(
      ctx,
      place,
      {
        discussion_id: discussion.id,
        user_id: authorId,
        body,
        parent_id: parent.id,
        subject: options.subject ?? null,
        private_to_user_id: options.privately ? parent.user_id : null,
      },
      options,
    )
    // A private reply must not show in the list, not even as a newer date.
    if (!options.privately) await ctx.db.updateTable('discussions').set({ last_post_at: new Date(), updated_at: new Date() }).where('id', '=', discussion.id).execute()
    await afterPosting(ctx, place, discussion, authorId, options)
    await tellAbout(ctx, place, discussion, post, options)
    return post
  })
}

export const openingOf = async (ctx: Context, discussionId: number): Promise<Post> =>
  found(await ctx.db.selectFrom('posts').selectAll().where('discussion_id', '=', discussionId).where('parent_id', 'is', null).orderBy('id').limit(1).executeTakeFirst())

type NewPost = Pick<Post, 'discussion_id' | 'user_id' | 'body'> & Partial<Pick<Post, 'parent_id' | 'subject' | 'private_to_user_id'>>

async function addPost(ctx: Context, place: Place, values: NewPost, { uploads = [] }: Posting): Promise<Post> {
  const now = new Date()
  const post = await ctx.db
    .insertInto('posts')
    .values({ ...values, word_count: words(values.body), created_at: now, updated_at: now })
    .returningAll()
    .executeTakeFirstOrThrow()
  await attach(ctx, place, post.id, uploads)
  return post
}

/** Within the limits of the forum, together with what the post has already. */
async function attach(ctx: Context, { activity, forum }: Place, postId: number, uploads: string[]): Promise<void> {
  if (uploads.length === 0) return
  const kept = await files.of(ctx, 'post', postId, 'content')
  if (kept.length + uploads.length > forum.max_attachments) fieldErrors({ uploads: attachmentLimit(forum.max_attachments) })
  const course = await ctx.db.selectFrom('courses').select('max_upload_mb').where('id', '=', activity.course_id).executeTakeFirstOrThrow()
  // Uploads come from a form, so there is a person.
  for (const upload of uploads) await files.store(ctx as PersonContext, { to: ['post', postId], collection: 'content', upload, course, maxKb: forum.max_attachment_kb })
}

/** A new subject on the opening post renames the discussion. */
export async function edit(
  ctx: Context,
  place: Place,
  post: Post,
  byId: number,
  { body, subject, uploads = [] }: { body: string; subject: string; uploads?: string[] },
): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const opening = post.parent_id === null
    const renamed =
      opening &&
      (
        await ctx.db
          .updateTable('discussions')
          .set({ title: subject, updated_at: new Date() })
          .where('id', '=', post.discussion_id)
          .where('title', '!=', subject)
          .returning('id')
          .execute()
      ).length > 0
    const own = opening ? null : subject
    if (!renamed && body === post.body && own === post.subject && uploads.length === 0) return

    await attach(ctx, place, post.id, uploads)
    const now = new Date()
    await ctx.db
      .updateTable('posts')
      .set({ body, subject: own, word_count: words(body), edited_at: now, edited_by: byId === post.user_id ? null : byId, updated_at: now })
      .where('id', '=', post.id)
      .execute()
    if (byId !== post.user_id) {
      await audit(ctx, 'post.updated', { subject: ['post', post.id], courseId: place.activity.course_id, userId: byId, data: { discussion_id: post.discussion_id } })
    }
  })
}

/** The post stays in the thread as a placeholder without its text. */
export async function removePost(ctx: Context, place: Place, post: Post): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.updateTable('posts').set({ deleted_at: new Date(), updated_at: new Date() }).where('id', '=', post.id).execute()
    await audit(ctx, 'post.removed', { subject: ['post', post.id], courseId: place.activity.course_id, data: { discussion_id: post.discussion_id } })
    await recount(ctx, place, [post.user_id])
  })
}

export async function remove(ctx: Context, place: Place, discussion: Discussion): Promise<void> {
  refuseSingle(place)
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.updateTable('discussions').set({ deleted_at: new Date(), updated_at: new Date() }).where('id', '=', discussion.id).execute()
    const opening = await openingOf(ctx, discussion.id)
    await audit(ctx, 'post.removed', {
      subject: ['post', opening.id],
      courseId: place.activity.course_id,
      data: { discussion_id: discussion.id, whole_discussion: true },
    })
    await recount(ctx, place, await authorsOf(ctx, discussion.id))
  })
}

export async function pin(ctx: Context, place: Place, discussionId: number, on: boolean): Promise<void> {
  refuseSingle(place)
  await ctx.db.updateTable('discussions').set({ is_pinned: on, updated_at: new Date() }).where('id', '=', discussionId).execute()
}

/** Reopening starts the quiet time again, after which a discussion can lock itself. */
export async function lock(ctx: Context, discussionId: number, on: boolean): Promise<void> {
  await ctx.db
    .updateTable('discussions')
    .set({ is_locked: on, unlocked_at: on ? null : new Date(), updated_at: new Date() })
    .where('id', '=', discussionId)
    .execute()
}

export async function star(ctx: Context, discussionId: number, userId: number, on: boolean): Promise<void> {
  if (!on) await ctx.db.deleteFrom('discussion_stars').where('discussion_id', '=', discussionId).where('user_id', '=', userId).execute()
  else {
    await ctx.db
      .insertInto('discussion_stars')
      .values({ discussion_id: discussionId, user_id: userId })
      .onConflict((row) => row.doNothing())
      .execute()
  }
}

/** The forums of the same course that a discussion can move to. */
export const otherForums = (ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>): Promise<{ id: number; title: string }[]> =>
  ctx.db
    .selectFrom('activities')
    .innerJoin('forums', 'forums.activity_id', 'activities.id')
    .select(['activities.id', 'activities.title'])
    .where('activities.course_id', '=', activity.course_id)
    .where('activities.id', '!=', activity.id)
    .where('activities.deleted_at', 'is', null)
    .where('forums.type', '!=', 'single')
    .orderBy('activities.title')
    .orderBy('activities.id')
    .execute()

/** The caller looks the other forum up with otherForums(). */
export async function move(ctx: Context, from: Place, discussion: Discussion, to: Place): Promise<void> {
  refuseSingle(from)
  const course = await ctx.db.selectFrom('courses').select(['group_mode', 'group_mode_forced']).where('id', '=', to.activity.course_id).executeTakeFirstOrThrow()
  const group = groupMode(to.activity, course) === 'none' ? null : discussion.group_id

  if (group !== null && !(await groupsIn(ctx, to.activity)).some((one) => one.id === group)) fieldErrors({ forum: 'That forum does not use the group of this discussion.' })

  await inTransaction(ctx, async (ctx) => {
    const theirs = to.forum.type === 'eachuser' && (await theirDiscussion(ctx, to.activity.id, discussion.user_id))
    if (theirs) fieldErrors({ forum: `${theirs.name} already has a discussion there, and each person can have one.` })
    await ctx.db.updateTable('discussions').set({ activity_id: to.activity.id, group_id: group, updated_at: new Date() }).where('id', '=', discussion.id).execute()
    await audit(ctx, 'discussion.moved', {
      subject: ['discussion', discussion.id],
      courseId: to.activity.course_id,
      data: { from: from.activity.id, to: to.activity.id },
    })
    const authors = await authorsOf(ctx, discussion.id)
    await recount(ctx, from, authors)
    await recount(ctx, to, authors)
  })
}

/** For a forum with one discussion each. */
async function theirDiscussion(ctx: Context, activityId: number, userId: number): Promise<{ name: string } | undefined> {
  await takeTurns(ctx, activityId)
  return ctx.db
    .selectFrom('discussions')
    .innerJoin('users', 'users.id', 'discussions.user_id')
    .select('users.name')
    .where('discussions.activity_id', '=', activityId)
    .where('discussions.user_id', '=', userId)
    .where('discussions.deleted_at', 'is', null)
    .limit(1)
    .executeTakeFirst()
}

/** The discussion of a single simple forum. */
export const singleOf = (ctx: Context, activityId: number): Promise<Discussion | undefined> =>
  ctx.db.selectFrom('discussions').selectAll().where('activity_id', '=', activityId).where('deleted_at', 'is', null).orderBy('id').limit(1).executeTakeFirst()

/** A single simple discussion always has its one topic, named after the forum and opened by its description. */
export async function keepSingle(ctx: Context, place: Place, authorId: number): Promise<void> {
  const { title } = place.activity
  const body = place.activity.intro || title
  const discussion = await singleOf(ctx, place.activity.id)
  if (discussion) await edit(ctx, place, await openingOf(ctx, discussion.id), authorId, { body, subject: title })
  else await start(ctx, place, authorId, title, body, { subscribe: false })
}

/* Limits, and who has done enough */

export type Allowance = { posted: number; limit: number; warn: boolean; blocked: boolean }

/** The forum's limit against spam for this person. Null when it does not apply to them. Removed posts count, or removing would be a way round it. */
export async function allowance(ctx: Context, { activity, forum, staff }: Place, userId: number): Promise<Allowance | null> {
  const { block_period_days: days, block_threshold: limit, warn_threshold: warn } = forum
  if (!days || !limit || staff) return null
  const { posted } = await postsIn(ctx, activity.id)
    .select(sql<number>`count(*)`.as('posted'))
    .where('posts.user_id', '=', userId)
    .where('posts.created_at', '>=', minutesAgo(days * 24 * 60))
    .executeTakeFirstOrThrow()
  return { posted, limit, warn: warn > 0 && posted >= warn, blocked: posted >= limit }
}

/** Requests at the same moment wait for each other here, until the transaction ends, so that each one counts the others. */
const takeTurns = (ctx: Context, activityId: number) => ctx.db.selectFrom('forums').select('activity_id').where('activity_id', '=', activityId).forNoKeyUpdate().execute()

async function refuseWhenBlocked(ctx: Context, place: Place, authorId: number): Promise<void> {
  if (place.forum.block_threshold && place.forum.block_period_days && !place.staff) await takeTurns(ctx, place.activity.id)
  const left = await allowance(ctx, place, authorId)
  if (left?.blocked) fieldErrors({ body: `You have reached the limit of ${left.limit} posts for now. Try again later.` })
}

const postsIn = (ctx: Context, activityId: number) =>
  ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .where('discussions.activity_id', '=', activityId)
    .where('discussions.deleted_at', 'is', null)

/** Who has posted what the forum asks for to finish it. With no counters set, one post of any kind is enough. */
export async function finishers(ctx: Context, forum: Forum, among?: number[]): Promise<number[]> {
  const started = sql<number>`count(*) filter (where posts.parent_id is null)`
  const replied = sql<number>`count(posts.parent_id)`
  let query = postsIn(ctx, forum.activity_id)
    .select('posts.user_id')
    .where('posts.deleted_at', 'is', null)
    .groupBy('posts.user_id')
    .having(sql<number>`count(*)`, '>=', Math.max(1, forum.completion_posts))
    .having(started, '>=', forum.completion_discussions)
    .having(replied, '>=', forum.completion_replies)
  if (among) query = query.where('posts.user_id', '=', oneOf(among))
  return (await query.execute()).map((row) => row.user_id)
}

async function afterPosting(ctx: Context, { activity, forum }: Place, discussion: Discussion, authorId: number, { subscribe }: Posting): Promise<void> {
  if (activity.completion_rule === 'submitted') await completion.record(ctx, activity, await finishers(ctx, forum, [authorId]), 'submitted')
  if (!canChoose(forum)) return
  const wants = subscribe ?? (await preferences.get(ctx, authorId, 'forum_auto_subscribe', true))
  // Without a word about it nobody is unsubscribed.
  if (wants || subscribe === false) await chooseDiscussion(ctx, discussion.id, authorId, wants)
}

/** After posts left or joined a forum: whether these people have posted enough, and their marks from ratings. */
async function recount(ctx: Context, place: Place, authorIds: number[]): Promise<void> {
  const { activity, forum } = place
  if (activity.completion_rule === 'submitted') {
    const done = await finishers(ctx, forum, authorIds)
    await completion.record(ctx, activity, done, 'submitted')
    await completion.forget(
      ctx,
      activity,
      authorIds.filter((id) => !done.includes(id)),
    )
  }
  await recountRatings(ctx, place, authorIds)
}

const authorsOf = async (ctx: Context, discussionId: number): Promise<number[]> =>
  (await ctx.db.selectFrom('posts').select('user_id').distinct().where('discussion_id', '=', discussionId).where('deleted_at', 'is', null).execute()).map((row) => row.user_id)

/** The one topic of a single simple discussion belongs to the forum and goes with it. */
function refuseSingle({ forum }: Place): void {
  if (forum.type === 'single') refuse()
}
