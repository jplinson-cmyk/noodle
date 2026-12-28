import { type WikiSettings, wikiSettings } from '../../../shared/knowledge.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'

const defaults: WikiSettings = { mode: 'collaborative', first_page: '' }

/** Also when every page was removed: each of them has its owner. */
export const isStarted = async (ctx: Context, activityId: number): Promise<boolean> =>
  (await ctx.db.selectFrom('wiki_pages').select('id').where('activity_id', '=', activityId).limit(1).executeTakeFirst()) !== undefined

export const wikiType = defineActivityType<WikiSettings>({
  key: 'wiki',
  label: 'Wiki',
  description: 'Linked pages that people write and improve together.',
  icon: 'document-duplicate',
  category: 'collaboration',
  defaults,
  settings: wikiSettings,
  async load(ctx, { id }) {
    const row = await ctx.db.selectFrom('wikis').select(['mode', 'first_page']).where('activity_id', '=', id).executeTakeFirst()
    return (row ?? defaults) as WikiSettings
  },
  /** The first page keeps its name, and once somebody has written, pages keep their owner. */
  async save(ctx, { id }, { mode, first_page }) {
    const now = new Date()
    const started = await isStarted(ctx, id)
    await ctx.db
      .insertInto('wikis')
      .values({ activity_id: id, mode, first_page, created_at: now, updated_at: now })
      .onConflict((conflict) => conflict.column('activity_id').doUpdateSet({ ...(!started && { mode }), updated_at: now }))
      .execute()
  },
  reset: clear,
})

/** Everything people wrote in this activity goes for good, also what was removed before. */
async function clear(ctx: Context, { id }: Activity): Promise<void> {
  while (true) {
    const pages = await ctx.db.selectFrom('wiki_pages').select('id').where('activity_id', '=', id).orderBy('id').limit(200).execute()
    if (pages.length === 0) return
    const ids = pages.map((page) => page.id)
    await files.remove(ctx, ...(await files.of(ctx, 'wiki_page', ids)))
    await ctx.db.deleteFrom('wiki_comments').where('wiki_page_id', '=', oneOf(ids)).execute()
    await ctx.db.deleteFrom('wiki_versions').where('wiki_page_id', '=', oneOf(ids)).execute()
    await ctx.db.deleteFrom('wiki_pages').where('id', '=', oneOf(ids)).execute()
  }
}
