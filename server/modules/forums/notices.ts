import { countWords, postUrl } from '../../../shared/forums.ts'
import { config } from '../../config.ts'
import type { Context } from '../../core/context.ts'
import { type Letter, type NoticeType, notify } from '../../core/notify.ts'
import { oneOf } from '../../core/standing.ts'
import { isAnnouncements } from '../../rights/discussion.ts'
import { asPerson, isYes, post as rights } from '../../rights/index.ts'
import { editMinutes } from '../../rights/post.ts'
import { type Discussion, headingOf, type Place, type Post } from './forum.ts'
import { audience } from './subscriptions.ts'

/**
 * What the site says about posts. The bell names the topic but never quotes the text, so removed words do not live on
 * there. The email quotes the text as it is when it goes out.
 */

/** Everybody who follows the discussion, or only the one person a private reply is for. */
export async function tellAbout(ctx: Context, place: Place, discussion: Discussion, post: Post, { mail_now = false }: { mail_now?: boolean }): Promise<void> {
  const { activity } = place
  const privately = post.private_to_user_id !== null
  const announcement = isAnnouncements(place.forum) && post.parent_id === null
  const people = (privately ? [post.private_to_user_id as number] : await audience(ctx, place, discussion.id)).filter((id) => id !== post.user_id)
  if (people.length === 0) return

  const [author, course] = await Promise.all([
    ctx.db.selectFrom('users').select('name').where('id', '=', post.user_id).executeTakeFirstOrThrow(),
    ctx.db.selectFrom('courses').select('title').where('id', '=', activity.course_id).executeTakeFirstOrThrow(),
  ])
  const notice = {
    type: announcement ? 'forum.announcement' : 'forum.post',
    title: announcement
      ? `New announcement: ${discussion.title}`
      : privately
        ? `Private reply to you in "${discussion.title}"`
        : `New ${post.parent_id === null ? 'discussion:' : 'reply in'} "${discussion.title}"`,
    body: `${author.name} in ${activity.title}, ${course.title}`,
    url: postUrl(post),
    courseId: activity.course_id,
    senderId: post.user_id,
    data: { postId: post.id },
    at: discussion.display_from,
  }
  if (announcement) return notify(ctx, people, notice)

  // An email waits until its author can no longer change the post.
  const settled = mail_now ? null : new Date(Date.now() + (await editMinutes(ctx)) * 60_000)
  const mailAt = [discussion.display_from, settled].reduce((latest, one) => (one && (!latest || one > latest) ? one : latest), null)
  // People with a daily summary get the post in there. A private reply is never part of a summary.
  const summed = new Set(privately ? [] : await withSummary(ctx, people))
  await notify(
    ctx,
    people.filter((id) => !summed.has(id)),
    { ...notice, mailAt },
  )
  await notify(ctx, [...summed], { ...notice, only: 'web' })
}

async function withSummary(ctx: Context, userIds: number[]): Promise<number[]> {
  const rows = await ctx.db.selectFrom('user_preferences').select(['user_id', 'value']).where('name', '=', 'forum_digest').where('user_id', '=', oneOf(userIds)).execute()
  return rows.filter((row) => JSON.parse(row.value ?? '"none"') !== 'none').map((row) => row.user_id)
}

/** Asked when the notice goes out, so what was hidden, removed or moved in the meantime counts. */
async function mayStillRead(ctx: Context, userIds: number[], { postId }: Record<string, unknown>): Promise<number[]> {
  const post = await ctx.db.selectFrom('posts').selectAll().where('id', '=', Number(postId)).where('deleted_at', 'is', null).executeTakeFirst()
  if (!post) return []
  const users = await ctx.db.selectFrom('users').selectAll().where('id', '=', oneOf(userIds)).execute()
  const allowed: number[] = []
  // shortcut: a few queries for each person, in the worker. Ask availability.rulesFor() for everyone at once when courses pass about 1,000 people.
  for (const user of users) if (isYes(await rights.view(asPerson(ctx, user), post))) allowed.push(user.id)
  return allowed
}

const letterWith =
  (reason: string) =>
  async (ctx: Context, _: number, { postId }: Record<string, unknown>): Promise<Letter> => {
    const post = await ctx.db
      .selectFrom('posts')
      .innerJoin('users', 'users.id', 'posts.user_id')
      .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
      .innerJoin('activities', 'activities.id', 'discussions.activity_id')
      .innerJoin('courses', 'courses.id', 'activities.course_id')
      .select(['posts.subject', 'posts.parent_id', 'posts.body', 'users.name', 'discussions.title', 'activities.title as forum', 'courses.title as course', 'courses.code'])
      .where('posts.id', '=', Number(postId))
      .executeTakeFirstOrThrow()
    const heading = headingOf(post, post.title)
    return {
      subject: `[${post.code}] ${post.forum}: ${heading}`,
      greeting: heading,
      lines: [`By ${post.name} in ${post.course}`],
      markdown: post.body,
      button: 'Open the discussion',
      after: [reason],
    }
  }

/** One email a day with the posts of the forums a person follows. */
async function digestLetter(ctx: Context, _: number, data: Record<string, unknown>): Promise<Letter> {
  const { postIds, full } = data as { postIds: number[]; full: boolean }
  const posts = await ctx.db
    .selectFrom('posts')
    .innerJoin('users', 'users.id', 'posts.user_id')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .innerJoin('activities', 'activities.id', 'discussions.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .select(['posts.id', 'posts.discussion_id', 'posts.subject', 'posts.parent_id', 'posts.body', 'users.name', 'discussions.title', 'activities.id as forum_id'])
    .select(['activities.title as forum', 'courses.title as course'])
    .where('posts.id', '=', oneOf(postIds))
    .where('posts.deleted_at', 'is', null)
    .where('discussions.deleted_at', 'is', null)
    .orderBy('posts.created_at')
    .orderBy('posts.id')
    .execute()

  const parts = [...Map.groupBy(posts, (post) => post.forum_id).values()].flatMap((some) => [
    `**${plain(`${some[0]?.course} / ${some[0]?.forum}`)}**`,
    ...some.flatMap((post) => [
      `[${plain(headingOf(post, post.title))}](${new URL(postUrl(post), config.url)}), ${plain(post.name)}`,
      // Quoted, so that a list or a code block that somebody left open ends with the post.
      ...(full ? [post.body.replace(/^/gm, '> ')] : []),
    ]),
  ])
  return {
    subject: `Forum summary: ${countWords(posts.length, 'new post')}`,
    greeting: 'New in your forums',
    lines: [],
    markdown: parts.join('\n\n'),
    button: null,
    after: ['Change how often you get this under Preferences, Forum preferences.'],
  }
}

/** Titles and names stand in Markdown there, and must not be able to make a link of their own. */
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>&~]/g, '\\$&')

export const forumNotices: NoticeType[] = [
  {
    key: 'forum.post',
    group: 'Forum',
    label: 'New posts in forums and discussions you follow',
    still: mayStillRead,
    letter: letterWith('You get this because you follow this forum or discussion. Open it and turn off "Subscribe" to stop.'),
  },
  { key: 'forum.digest', group: 'Forum', label: 'Daily forum summary, if you chose one', web: null, letter: digestLetter },
  {
    key: 'forum.announcement',
    group: 'Course',
    label: 'Course announcements',
    still: mayStillRead,
    letter: letterWith('Everyone in the course gets its announcements.'),
  },
]
