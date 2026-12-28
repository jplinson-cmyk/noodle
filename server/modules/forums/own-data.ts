import type { Context } from '../../core/context.ts'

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
