import { defineModule } from '../../core/module.ts'
import { sendMessagesWith } from '../../core/notify.ts'
import { sendToEach, stillUnread } from './conversations.ts'
import { erase, ownData } from './own-data.ts'
import { messagesRouter } from './router.ts'

sendMessagesWith(sendToEach)

export const messages = defineModule({
  name: 'messages',
  router: messagesRouter,
  notices: [
    { key: 'message.received', group: 'Messages', label: 'Personal messages, when you have not read them yet', web: null, still: stillUnread },
    { key: 'message.contact_request', group: 'Messages', label: 'Contact requests', mail: false },
  ],
  ownData,
  erase,
  on: {
    /** The messages stay, but nobody can open them any more. */
    async 'group.deleting'(ctx, { groupId }) {
      await ctx.db.updateTable('conversations').set({ group_id: null }).where('group_id', '=', groupId).execute()
    },
  },
})
