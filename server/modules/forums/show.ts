import { type SqlBool, sql } from 'kysely'
import { type Aggregate, type DisplayMode, displayModes } from '../../../shared/forums.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf, standings } from '../../core/standing.ts'
import { isLocked, isShownNow, reply as mayReply } from '../../rights/discussion.ts'
import { isFuture, isPast, minutesAgo } from '../../rights/facts.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { editMinutes, mayReadReplies } from '../../rights/post.ts'
import { filesOf, personOf, topOf } from './board.ts'
import { otherForums } from './discussions.ts'
import { canChoose, type Discussion, headingOf, listed, me, type Place } from './forum.ts'
import { aggregate, shownToAuthor } from './ratings.ts'
import { followed } from './subscriptions.ts'
import { pageOf, pageWith, perPage, readThread } from './thread.ts'
import { newAmong } from './tracking.ts'

/** Replies in the way this person reads. Kept for the next time. */
export async function modeOfReader(ctx: Context): Promise<DisplayMode> {
  const mode = await preferences.get<string>(ctx, me(ctx), 'forum_displaymode', 'nested')
  return mode in displayModes ? (mode as DisplayMode) : 'nested'
}

/** post: opens the page that this post is on, whatever order the person reads in. */
export async function readDiscussion(ctx: Context, place: Place, discussion: Discussion, at: { page: number; post?: number | null }) {
  const { activity, forum, staff } = place
  const mode = await modeOfReader(ctx)
  const thread = await readThread(ctx, place, discussion.id, mode)
  const total = thread.units.length
  const page = at.post ? pageWith(thread, at.post) : Math.min(at.page, Math.max(1, Math.ceil(total / perPage)))
  const locked = isLocked(discussion, forum)
  const canReply = isYes(await mayReply(ctx, discussion))
  const single = forum.type === 'single'
  const starred = await ctx.db.selectFrom('discussion_stars').select('user_id').where('discussion_id', '=', discussion.id).where('user_id', '=', me(ctx)).executeTakeFirst()

  return {
    top: await topOf(ctx, place),
    id: discussion.id,
    title: discussion.title,
    pinned: discussion.is_pinned,
    hidden: !isShownNow(discussion),
    locked,
    starred: starred !== undefined,
    staff,
    single,
    mode,
    page,
    total,
    canReply,
    canChoose: canChoose(forum),
    follows: (await followed(ctx, forum, [discussion.id])).has(discussion.id),
    hidesReplies: !(await mayReadReplies(ctx, discussion)),
    files: filesOf(forum),
    rating: forum.rating_roles === 'none' ? null : { max: forum.rating_max, aggregate: forum.rating_aggregate as Aggregate },
    otherForums: staff && !single ? await otherForums(ctx, activity) : [],
    ...(single ? { newer: null, older: null } : await neighbours(ctx, place, discussion)),
    posts: await readPosts(ctx, place, discussion, pageOf(thread, page), canReply),
  }
}

/** What stands in each post, and which buttons it has. The right to reply was asked once, because rights/post.ts would ask again for every post. */
async function readPosts(ctx: Context, { activity, forum, staff }: Place, discussion: Discussion, rows: { id: number; depth: number }[], canReply: boolean) {
  const ids = rows.map((row) => row.id)
  const rated = forum.rating_roles !== 'none'
  const [posts, attached, ratings, fresh] = await Promise.all([
    ctx.db
      .selectFrom('posts')
      .innerJoin('users as author', 'author.id', 'posts.user_id')
      .leftJoin('users as editor', 'editor.id', 'posts.edited_by')
      .leftJoin('users as target', 'target.id', 'posts.private_to_user_id')
      .selectAll('posts')
      .select(['author.name', 'author.avatar_file_id', 'editor.name as editor_name', 'target.name as target_name'])
      .where('posts.id', '=', oneOf(ids))
      .execute(),
    files.of(ctx, 'post', ids, 'content'),
    rated ? ctx.db.selectFrom('post_ratings').select(['post_id', 'user_id', 'rating']).where('post_id', '=', oneOf(ids)).execute() : [],
    newAmong(ctx, forum, ids),
  ])
  const byId = new Map(posts.map((post) => [post.id, post]))
  const filesByPost = Map.groupBy(attached, (file) => file.attachable_id)
  const ratingsByPost = Map.groupBy(ratings, (rating) => rating.post_id)
  const editableSince = minutesAgo(await editMinutes(ctx))
  const rates = rated && !isFuture(forum.rating_from) && !isPast(forum.rating_to) && (staff || (forum.rating_roles === 'all' && (await rights.learnsWithin(ctx, activity.id))))
  const ownRatings = rated && !staff && (await shownToAuthor(ctx, forum))
  // Staff can answer a student so that only that student sees it.
  const standing = staff ? await standings(ctx, [activity.course_id], [...new Set(posts.map((post) => post.user_id))]) : null

  return rows.map(({ id, depth }) => {
    const post = byId.get(id)
    if (!post || post.deleted_at !== null) return { id, depth, removed: true as const }

    const own = post.user_id === me(ctx)
    const given = ratingsByPost.get(id) ?? []
    const mark = aggregate(
      forum,
      given.map((one) => one.rating),
    )
    const update = staff || (canReply && own && post.created_at !== null && post.created_at > editableSince)
    const isPrivate = post.private_to_user_id !== null

    return {
      id,
      depth,
      removed: false as const,
      opening: post.parent_id === null,
      heading: headingOf(post, discussion.title),
      author: personOf(post.name, post.avatar_file_id),
      created_at: post.created_at,
      edited_at: post.edited_at,
      editor: post.editor_name,
      privateTo: post.target_name,
      body: post.body,
      files: (filesByPost.get(id) ?? []).map(files.view),
      words: forum.show_word_count ? post.word_count : null,
      isNew: fresh.has(id),
      // Ratings of others are for staff, and for the person who wrote the post unless their mark is hidden.
      rated: mark !== null && (staff || (ownRatings && own)) ? { mark, count: given.length } : null,
      ownRating: given.find((one) => one.user_id === me(ctx))?.rating ?? null,
      can: {
        update,
        delete: update && post.parent_id !== null,
        reply: canReply && !isPrivate,
        rate: rates && !own && !isPrivate,
        replyPrivately: canReply && !isPrivate && standing?.(activity.course_id, post.user_id).learns === true,
      },
    }
  })
}
export type ShownPost = Awaited<ReturnType<typeof readPosts>>[number]

/** The discussions beside this one, by their last post. */
async function neighbours(ctx: Context, place: Place, discussion: Discussion) {
  const inList = await listed(ctx, place)
  const near = async (newer: boolean) => {
    const order = newer ? 'asc' : 'desc'
    const here = sql`(${discussion.last_post_at}::timestamp, ${discussion.id}::bigint)`
    const beside = newer ? sql<SqlBool>`(discussions.last_post_at, discussions.id) > ${here}` : sql<SqlBool>`(discussions.last_post_at, discussions.id) < ${here}`
    const row = await ctx.db
      .selectFrom('discussions')
      .select(['id', 'title'])
      .where(inList)
      .where(beside)
      .orderBy('last_post_at', order)
      .orderBy('id', order)
      .limit(1)
      .executeTakeFirst()
    return row ?? null
  }
  return { newer: await near(true), older: await near(false) }
}
