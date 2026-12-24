import { type Context, once } from '../core/context.ts'
import { settings } from '../core/settings.ts'
import { learnsWithin, marksIn, within } from './activity.ts'
import type { Answer } from './answer.ts'
import * as discussion from './discussion.ts'
import { type DiscussionRow, findDiscussion, findForum } from './discussion.ts'
import { isFuture, isPast, me, minutesAgo, type Row } from './facts.ts'

type PostRow = Row<'posts', 'discussion_id' | 'user_id' | 'parent_id' | 'private_to_user_id' | 'created_at' | 'deleted_at'>

/** How long people can change their own post. */
export const editMinutes = (ctx: Context): Promise<number> => settings.get(ctx, 'post_edit_minutes')

/** In a question and answer forum the answers open once the person's own answer can no longer change. */
export async function mayReadReplies(ctx: Context, topic: Pick<DiscussionRow, 'id' | 'activity_id'>): Promise<boolean> {
  if ((await findForum(ctx, topic.activity_id))?.type !== 'qanda' || (await marksIn(ctx, topic.activity_id))) return true
  return once(ctx, `answered ${topic.id}`, async () => {
    const answer = await ctx.db
      .selectFrom('posts')
      .select('id')
      .where('discussion_id', '=', topic.id)
      .where('user_id', '=', me(ctx))
      .where('parent_id', 'is not', null)
      .where('deleted_at', 'is', null)
      .where('created_at', '<=', minutesAgo(await editMinutes(ctx)))
      .limit(1)
      .executeTakeFirst()
    return answer !== undefined
  })
}

/** The rules for one post. The list of a page can filter with this too: it asks the database once per discussion. */
export async function view(ctx: Context, post: PostRow): Promise<Answer> {
  const topic = await findDiscussion(ctx, post.discussion_id)
  if (!topic) return 'missing'
  const seen = await discussion.view(ctx, topic)
  if (seen !== 'yes' || (await marksIn(ctx, topic.activity_id))) return seen
  const own = post.user_id === me(ctx)
  if (post.deleted_at !== null) return 'missing'
  if (post.private_to_user_id !== null) return own || post.private_to_user_id === me(ctx) ? 'yes' : 'missing'
  return post.parent_id === null || own || (await mayReadReplies(ctx, topic)) ? 'yes' : 'missing'
}

const refusal = async (ctx: Context, topic: DiscussionRow | undefined): Promise<Answer> => (topic ? within.refusal(ctx, topic.activity_id) : 'missing')

/** A private reply ends there: nobody replies to it. */
export async function reply(ctx: Context, post: PostRow): Promise<Answer> {
  const topic = await findDiscussion(ctx, post.discussion_id)
  return !topic || post.deleted_at !== null || post.private_to_user_id !== null ? refusal(ctx, topic) : discussion.reply(ctx, topic)
}

/** The author for a short time after posting, and staff always. The page says when someone else made a change. */
export async function update(ctx: Context, post: PostRow): Promise<Answer> {
  const topic = await findDiscussion(ctx, post.discussion_id)
  if (!topic || post.deleted_at !== null) return refusal(ctx, topic)
  if (await marksIn(ctx, topic.activity_id)) return discussion.moderate(ctx, topic)
  const inTime = post.created_at !== null && post.created_at > minutesAgo(await editMinutes(ctx))
  return post.user_id === me(ctx) && inTime ? discussion.reply(ctx, topic) : refusal(ctx, topic)
}

/** The opening post goes only with its discussion. */
const remove = async (ctx: Context, post: PostRow): Promise<Answer> => (post.parent_id === null ? refusal(ctx, await findDiscussion(ctx, post.discussion_id)) : update(ctx, post))

export { remove as delete }

/** Give a mark to one post. Never your own. */
export async function rate(ctx: Context, post: PostRow): Promise<Answer> {
  const topic = await findDiscussion(ctx, post.discussion_id)
  const forum = topic && (await findForum(ctx, topic.activity_id))
  if (!topic || !forum) return refusal(ctx, topic)
  const open =
    post.deleted_at === null &&
    post.private_to_user_id === null &&
    post.user_id !== me(ctx) &&
    !isFuture(forum.rating_from) &&
    !isPast(forum.rating_to) &&
    (((await marksIn(ctx, topic.activity_id)) && ['staff', 'all'].includes(forum.rating_roles)) || (forum.rating_roles === 'all' && (await learnsWithin(ctx, topic.activity_id))))
  return open ? discussion.view(ctx, topic) : refusal(ctx, topic)
}
