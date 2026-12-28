import { sql } from 'kysely'
import { type Activity, defineActivityType } from '../../../../server/core/activities.ts'
import type { Context } from '../../../../server/core/context.ts'
import { fieldErrors } from '../../../../server/core/errors.ts'
import { oneOf } from '../../../../server/core/standing.ts'
import { time } from '../../../../server/core/time.ts'
import { completionLabel } from '../../../../shared/course.ts'
import { type ChecklistSettings, checklistSettings, emptyItem, mostItems } from '../shared/checklist.ts'
import { deleteTicks, doneBy, settle, tickedItems, whoTicksIn } from './checklists.ts'
import { type ItemRow, tables } from './tables.ts'

const type = defineActivityType<ChecklistSettings>({
  key: 'checklist',
  label: 'Checklist',
  description: 'A list of things to do, ticked by the student, by the teacher or by finishing another activity.',
  icon: 'check-circle',
  category: 'interactive',
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  completionLabel: (rule) => (rule === 'submitted' ? 'Tick everything you must do' : completionLabel(rule)),
  defaults: { items: Array(5).fill(emptyItem), who_ticks: 'student', removed: [] },
  settings: checklistSettings,

  /** With two empty rows to write in. */
  async load(ctx, activity) {
    const rows = await rowsOf(ctx, activity.id)
    const items = await Promise.all(
      rows.map(async ({ id, text, kind, due_at, linked_activity_id }) => ({ id, text, kind, due_at: (await time.forInput(ctx, due_at)) || null, linked_activity_id })),
    )
    return { items: [...items, emptyItem, emptyItem].slice(0, mostItems), who_ticks: await whoTicksIn(ctx, activity), removed: [] }
  },

  async save(ctx, activity, { items, who_ticks, removed }) {
    const db = tables(ctx)
    const activity_id = activity.id
    // With its place on the form, for what is wrong with it.
    const rows = items.map((item, place) => ({ ...item, place })).filter((item) => item.text !== '')
    if (rows.length === 0) fieldErrors({ 'settings.items': 'Write at least one item.' })
    if (activity.completion_rule === 'submitted' && !rows.some((row) => row.kind === 'must')) {
      fieldErrors({ 'settings.items': 'Students finish this list by ticking what they must do, so at least one item has to be a "Must do".' })
    }

    // Whoever ticks one of these at this moment is waited for, so no tick is deleted without a warning.
    const old = await db.selectFrom('checklist_items').select('id').where('activity_id', '=', activity_id).orderBy('id').forUpdate().execute()
    const gone = old.filter(({ id }) => !rows.some((row) => row.id === id)).map(({ id }) => id)
    const ticked = (await tickedItems(ctx, activity_id)).filter(({ id }) => gone.includes(id))
    if (ticked.some(({ id }) => !removed.includes(id))) {
      fieldErrors({
        'settings.removed': 'People have ticked items that you took out. Nothing is saved yet. Say below that they can go, or leave this page to keep them.',
      })
    }
    await deleteTicks(ctx, gone)
    await db.deleteFrom('checklist_items').where('id', '=', oneOf(gone)).execute()

    const now = new Date()
    await db
      .insertInto('checklist_lists')
      .values({ activity_id, who_ticks, created_at: now, updated_at: now })
      .onConflict((conflict) => conflict.column('activity_id').doUpdateSet({ who_ticks, updated_at: now }))
      .execute()

    const linkable = await linkableIn(ctx, activity, rows)
    for (const [position, { id, text, kind, due_at, linked_activity_id, place }] of rows.entries()) {
      const isHeading = kind === 'heading'
      const row = {
        text,
        kind,
        due_at: isHeading ? null : await time.toUtc(ctx, due_at, `settings.items.${place}.due_at`),
        linked_activity_id: isHeading || !linkable.includes(linked_activity_id ?? 0) ? null : linked_activity_id,
        position,
      }
      // The id of an item elsewhere, as in a copied list, only adds an item here.
      if (old.some((item) => item.id === id)) await db.updateTable('checklist_items').set(row).where('id', '=', id).execute()
      else
        await db
          .insertInto('checklist_items')
          .values({ ...row, activity_id })
          .execute()
    }
    await settle(ctx, activity)
  },

  submitters: (ctx, activity) => doneBy(ctx, activity),
  reset: async (ctx, { id }) =>
    deleteTicks(
      ctx,
      (await rowsOf(ctx, id)).map((item) => item.id),
    ),
  staffLinks: ({ id }) => [{ label: 'Students', url: `/addons/checklist/activities/${id}/overview` }],
})

export const checklistType: typeof type = {
  ...type,
  /** An empty list, such as one that came back from "Deleted items", stays empty. */
  async duplicate(ctx, from, to) {
    if ((await rowsOf(ctx, from.id)).length > 0) await type.duplicate(ctx, from, to)
  },
}

const rowsOf = (ctx: Context, activityId: number): Promise<ItemRow[]> =>
  tables(ctx).selectFrom('checklist_items').selectAll().where('activity_id', '=', activityId).orderBy('position').orderBy('id').execute()

/** A link to anything else (a form that was tampered with, or a copy in another course) is left out, and then people tick the item. */
async function linkableIn(ctx: Context, activity: Activity, rows: { linked_activity_id: number | null }[]): Promise<number[]> {
  const found = await ctx.db
    .selectFrom('activities')
    .select('id')
    .where('course_id', '=', activity.course_id)
    .where('deleted_at', 'is', null)
    .where('id', '!=', activity.id)
    .where('id', '=', oneOf(rows.flatMap((row) => row.linked_activity_id ?? [])))
    .execute()
  return found.map(({ id }) => id)
}

/** For the settings form: what an item can be linked to, with what the items of this list are linked to already. */
export const linkable = (ctx: Context, courseId: number, listId: number | null): Promise<{ id: number; title: string; hasCompletion: boolean }[]> =>
  ctx.db
    .selectFrom('activities')
    .select(['id', 'title', sql<boolean>`completion_rule != 'none'`.as('hasCompletion')])
    .where('course_id', '=', courseId)
    .where('deleted_at', 'is', null)
    .where('id', '!=', listId ?? 0)
    .where((eb) =>
      eb.or([
        eb('completion_rule', '!=', 'none'),
        eb(
          'id',
          'in',
          tables(ctx)
            .selectFrom('checklist_items')
            .select('linked_activity_id')
            .where('activity_id', '=', listId ?? 0)
            .where('linked_activity_id', 'is not', null)
            .$castTo<{ linked_activity_id: number }>(),
        ),
      ]),
    )
    .orderBy('title')
    .orderBy('id')
    .execute()
