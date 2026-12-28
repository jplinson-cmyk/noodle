import { type CourseTables, defineModule } from '../../../../server/core/module.ts'
import { follow, ownChecklists } from './checklists.ts'
import { http } from './http.ts'
import { checklistRouter } from './router.ts'
import { tables } from './tables.ts'
import { checklistType } from './type.ts'

/** The type of the API, for apiOf<Api>() in web/. */
const site = { checklist: checklistRouter }
export type Site = typeof site

const checklist = defineModule({
  name: 'checklist',
  router: checklistRouter,
  http,
  activityTypes: [checklistType],
  // The program does not know these names, so TypeScript has to be told.
  contentTables: { checklist_lists: ['activities', 'activity_id'], checklist_items: ['activities', 'activity_id'] } as object as CourseTables,
  peopleTables: { checklist_ticks: ['checklist_items', 'checklist_item_id'] } as object as CourseTables,
  ownData: async (ctx, userId) => ({ checklists: await ownChecklists(ctx, userId) }),
  erase: async (ctx, userId) => void (await tables(ctx).deleteFrom('checklist_ticks').where('user_id', '=', userId).execute()),
  on: { 'activity.completed': (ctx, { activity, userIds }) => follow(ctx, activity.id, userIds) },
})
export default checklist
