import { askedFor, asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { ownData } from './own-data.ts'
import { sendPreset } from './presets.ts'
import { recordsRouter } from './router.ts'
import { sendEntries } from './spreadsheet.ts'
import { databaseType } from './type.ts'

export const records = defineModule({
  name: 'records',
  router: recordsRouter,
  activityTypes: [databaseType],
  http(app) {
    app.get(
      '/activities/:id/database/entries/export',
      asPerson((ctx, request, reply) => {
        const group = askedFor(request, 'group')
        // A group that is no number is none of theirs, and that is a 404.
        return sendEntries(ctx, numberIn(request), group === null ? null : Number(group) || 0, reply)
      }),
    )
    app.get(
      '/activities/:id/database/presets/download',
      asPerson((ctx, request, reply) => sendPreset(ctx, numberIn(request), reply)),
    )
  },
  contentTables: { record_sets: ['activities', 'activity_id'], record_fields: ['activities', 'activity_id'] },
  peopleTables: { records: ['activities', 'activity_id'], record_values: ['records', 'record_id'], record_comments: ['records', 'record_id'] },
  ownData,
  on: {
    // An entry keeps its group from being deleted. One that nobody sees any more does not.
    'group.deleting': async (ctx, { groupId }) => {
      await ctx.db.updateTable('records').set({ group_id: null }).where('group_id', '=', groupId).where('deleted_at', 'is not', null).execute()
    },
  },
})
