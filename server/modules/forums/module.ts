import { defineJob } from '../../core/jobs.ts'
import { defineModule } from '../../core/module.ts'
import { sendDigests } from './digests.ts'
import { forumNotices } from './notices.ts'
import { ownPosts } from './own-data.ts'
import { forumsRouter } from './router.ts'
import { prune } from './tracking.ts'
import { forumType } from './type.ts'

export const forums = defineModule({
  name: 'forums',
  router: forumsRouter,
  activityTypes: [forumType],
  notices: forumNotices,
  jobs: [defineJob({ name: 'forum-digests', every: '0 17 * * *', minutes: 60, run: sendDigests }), defineJob({ name: 'old-read-marks', every: '0 0 * * *', run: prune })],
  contentTables: { forums: ['activities', 'activity_id'] },
  peopleTables: {
    discussions: ['activities', 'activity_id'],
    posts: ['discussions', 'discussion_id'],
    post_ratings: ['posts', 'post_id'],
    forum_subscriptions: ['activities', 'activity_id'],
    discussion_subscriptions: ['discussions', 'discussion_id'],
  },
  on: {
    /** Nobody sees a removed discussion, so it must not keep a group that a teacher wants to delete. Any other one does. */
    async 'group.deleting'(ctx, { groupId }) {
      await ctx.db.updateTable('discussions').set({ group_id: null }).where('group_id', '=', groupId).where('deleted_at', 'is not', null).execute()
    },
  },
  ownData: async (ctx, userId) => ({ forum_posts: await ownPosts(ctx, userId) }),
})
