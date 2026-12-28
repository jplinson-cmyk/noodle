import { asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { glossaryType } from './glossary-type.ts'
import { ownData } from './own-data.ts'
import { knowledgeRouter } from './router.ts'
import { sendEntries } from './spreadsheet.ts'
import { wikiType } from './wiki-type.ts'

export const knowledge = defineModule({
  name: 'knowledge',
  router: knowledgeRouter,
  activityTypes: [glossaryType, wikiType],
  http(app) {
    app.get(
      '/activities/:id/glossary/export',
      asPerson((ctx, request, reply) => sendEntries(ctx, numberIn(request), reply)),
    )
  },
  contentTables: { glossaries: ['activities', 'activity_id'], glossary_categories: ['activities', 'activity_id'], wikis: ['activities', 'activity_id'] },
  peopleTables: {
    glossary_entries: ['activities', 'activity_id'],
    glossary_aliases: ['glossary_entries', 'glossary_entry_id'],
    glossary_category_entry: ['glossary_entries', 'glossary_entry_id'],
    glossary_comments: ['glossary_entries', 'glossary_entry_id'],
    wiki_pages: ['activities', 'activity_id'],
    wiki_versions: ['wiki_pages', 'wiki_page_id'],
    wiki_comments: ['wiki_pages', 'wiki_page_id'],
  },
  ownData,
  on: {
    // The pages of a group keep it from being deleted. One that was removed does not.
    'group.deleting': async (ctx, { groupId }) => {
      await ctx.db.updateTable('wiki_pages').set({ group_id: null }).where('group_id', '=', groupId).where('deleted_at', 'is not', null).execute()
    },
  },
})
