import { type FieldValues, newDatabase, type RecordSettings, recordSettings } from '../../../shared/records.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import * as completion from '../../core/completion.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { time } from '../../core/time.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { finished, readFields } from './database.ts'
import { erase } from './entries.ts'
import { addFields } from './fields.ts'

const read = (ctx: Context, activityId: number) => ctx.db.selectFrom('record_sets').selectAll().where('activity_id', '=', activityId).executeTakeFirst()

async function load(ctx: Context, { id }: Activity): Promise<RecordSettings> {
  const set = await read(ctx, id)
  if (!set) return newDatabase
  const { needs_approval, edit_approved, allows_comments, entries_to_complete, entries_to_view, max_entries } = set
  return {
    ...{ needs_approval, edit_approved, allows_comments, entries_to_complete, entries_to_view, max_entries },
    read_only_from: (await time.forInput(ctx, set.read_only_from)) || null,
    read_only_until: (await time.forInput(ctx, set.read_only_until)) || null,
  }
}

async function save(ctx: Context, activity: Activity, settings: RecordSettings): Promise<void> {
  const before = await read(ctx, activity.id)
  const now = new Date()
  const values = {
    ...settings,
    read_only_from: await time.toUtc(ctx, settings.read_only_from, 'settings.read_only_from'),
    read_only_until: await time.toUtc(ctx, settings.read_only_until, 'settings.read_only_until'),
    updated_at: now,
  }
  await ctx.db
    .insertInto('record_sets')
    .values({ ...values, activity_id: activity.id, created_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(values))
    .execute()
  if (before && before.entries_to_complete !== settings.entries_to_complete && activity.completion_rule === 'submitted') await completion.recheck(ctx, activity)
}

/** The fields and layouts go along, the entries do not. */
async function duplicate(ctx: Context, from: Activity, to: Activity): Promise<void> {
  for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
  await save(ctx, to, await load(ctx, from))
  const set = await read(ctx, from.id)
  if (!set) return
  const { sort_by, sort_descending, list_template, single_template } = set
  const fields = await readFields(ctx, from.id)
  const copies = await addFields(ctx, to.id, fields as FieldValues[])
  const sorted = fields.findIndex((field) => String(field.id) === sort_by)
  await ctx.db
    .updateTable('record_sets')
    .set({ sort_by: sorted < 0 ? sort_by : String(copies[sorted]), sort_descending, list_template, single_template })
    .where('activity_id', '=', to.id)
    .execute()
}

export const databaseType = defineActivityType<RecordSettings>({
  key: 'database',
  label: 'Database',
  description: 'A collection that students fill in together, one form for each entry, such as a gallery or a list of sources.',
  icon: 'circle-stack',
  category: 'collaboration',
  defaults: newDatabase,
  settings: recordSettings,
  load,
  save,
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  /** For those who set it up. */
  async staffLinks(activity, ctx) {
    if (!isYes(await rights.update(ctx, activity))) return []
    const at = `/activities/${activity.id}/database`
    return [
      { label: 'Fields', url: `${at}/fields` },
      { label: 'Templates', url: `${at}/templates` },
      { label: 'Presets', url: `${at}/presets` },
    ]
  },
  async submitters(ctx, { id }) {
    const set = await read(ctx, id)
    return set ? finished(ctx, set) : []
  },
  duplicate,
  reset: (ctx, { id }) => erase(ctx, id),
})
