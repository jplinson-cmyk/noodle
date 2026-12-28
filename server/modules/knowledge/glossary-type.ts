import { type GlossarySettings, glossarySettings } from '../../../shared/knowledge.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { removeAll } from './entries.ts'
import { addCategories, readCategories } from './glossary.ts'

const defaults: GlossarySettings = {
  approves_by_default: true,
  always_editable: true,
  allows_duplicates: false,
  allows_comments: false,
  auto_links: false,
  display_format: 'dictionary',
  per_page: 10,
  shows_alphabet: true,
  shows_all: true,
  shows_special: true,
  allows_print: true,
}

async function save(ctx: Context, { id }: Activity, settings: GlossarySettings): Promise<void> {
  const now = new Date()
  await ctx.db
    .insertInto('glossaries')
    .values({ ...settings, activity_id: id, created_at: now, updated_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet({ ...settings, updated_at: now }))
    .execute()
}

export const glossaryType = defineActivityType<GlossarySettings>({
  key: 'glossary',
  label: 'Glossary',
  description: 'A dictionary of terms that the class can build together.',
  icon: 'language',
  category: 'collaboration',
  usesGroups: false,
  defaults,
  settings: glossarySettings,
  async load(ctx, { id }) {
    const row = await ctx.db
      .selectFrom('glossaries')
      .select(Object.keys(defaults) as (keyof GlossarySettings)[])
      .where('activity_id', '=', id)
      .executeTakeFirst()
    return (row ?? defaults) as GlossarySettings
  },
  save,
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  async staffLinks(activity, ctx) {
    if (!isYes(await rights.update(ctx, activity))) return []
    const at = `/activities/${activity.id}/glossary`
    return [
      { label: 'Categories', url: `${at}/categories` },
      { label: 'Import and export', url: `${at}/import` },
    ]
  },
  async submitters(ctx, { id }) {
    const rows = await ctx.db.selectFrom('glossary_entries').select('user_id').distinct().where('activity_id', '=', id).where('deleted_at', 'is', null).execute()
    return rows.map((row) => row.user_id)
  },
  /** Categories are part of the set-up; entries are people's work. */
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await save(ctx, to, await glossaryType.load(ctx, from))
    const categories = await readCategories(ctx, from.id)
    if (categories.length > 0)
      await addCategories(
        ctx,
        to.id,
        categories.map(({ name }) => name),
      )
  },
  reset: (ctx, activity) => removeAll(ctx, activity),
})
