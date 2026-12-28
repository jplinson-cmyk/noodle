import { type Selectable, sql } from 'kysely'
import { blankItem, type Item, type ItemForm, type ItemType } from '../../../shared/feedback.ts'
import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { time } from '../../core/time.ts'
import type { DB } from '../../db/types.ts'

export type Settings = Selectable<DB['feedbacks']>
export type Survey = { activity: Activity; settings: Settings }

/**
 * The survey of an activity. Changes hold it until they are saved: `use` lets others answer at the same time, and `change` is for what
 * touches everybody, such as another question.
 */
export async function surveyOf(ctx: Context, activity: Activity, hold?: 'use' | 'change'): Promise<Survey> {
  const row = ctx.db.selectFrom('feedbacks').selectAll().where('activity_id', '=', activity.id)
  return { activity, settings: found(await (hold === 'change' ? row.forUpdate() : hold === 'use' ? row.forShare() : row).executeTakeFirst()) }
}

type Columns = Pick<Selectable<DB['feedback_items']>, 'id' | 'type' | 'prompt' | 'label' | 'is_required' | 'options'>

/** Noodle 1 left out what was not filled in, and kept the lowest and the highest number as text. */
export function itemOf({ id, type, prompt, label, is_required, options }: Columns): Item {
  const { choices = [], min = null, max = null, ...rest } = (options ?? {}) as Partial<Item>
  return {
    ...blankItem(type as ItemType),
    ...rest,
    ...{ id, prompt, is_required, label: label ?? '' },
    choices: choices.map((choice) => ({ id: choice.id, text: choice.text, value: choice.value ?? null })),
    min: min === null ? null : Number(min),
    max: max === null ? null : Number(max),
  }
}

/** In the order of the survey. */
export async function itemsOf(ctx: Context, activityId: number): Promise<Item[]> {
  const rows = await ctx.db
    .selectFrom('feedback_items')
    .select(['id', 'type', 'prompt', 'label', 'is_required', 'options'])
    .where('activity_id', '=', activityId)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')
    .execute()
  return rows.map(itemOf)
}

/** What an information says at this moment. The hour would show who wrote an anonymous answer. */
export async function informations(ctx: Context, { activity, settings }: Survey): Promise<Record<Item['shows'], string>> {
  const now = new Date()
  const course = await ctx.db
    .selectFrom('courses')
    .leftJoin('categories', 'categories.id', 'courses.category_id')
    .select(['courses.title', 'categories.name'])
    .where('courses.id', '=', activity.course_id)
    .executeTakeFirstOrThrow()
  return { course: course.title, category: course.name ?? '', date: settings.is_anonymous ? now.toISOString().slice(0, 10) : await time.show(ctx, now) }
}

/** The survey as people see it: `says` is the text of an information. */
export async function shownItems(ctx: Context, survey: Survey): Promise<(Item & { says: string })[]> {
  const items = await itemsOf(ctx, survey.activity.id)
  const says = items.some(({ type }) => type === 'information') ? await informations(ctx, survey) : null
  return items.map((item) => ({ ...item, says: item.type === 'information' && says ? says[item.shows] : '' }))
}

/** The options that people have picked, by question. */
export async function pickedIn(ctx: Context, activityId: number): Promise<Map<number, string[]>> {
  const { rows } = await sql<{ id: number; choice: string }>`
    select distinct item.id, picked.choice from feedback_items item join feedback_answers answer on answer.feedback_item_id = item.id
    cross join lateral json_array_elements_text(case when json_typeof(answer.value) = 'array' then answer.value else '[]' end) as picked (choice)
    where item.activity_id = ${activityId} and item.deleted_at is null and item.type in ('choice', 'rated')`.execute(ctx.db)
  return new Map([...Map.groupBy(rows, ({ id }) => id)].map(([id, all]) => [id, all.map(({ choice }) => choice)]))
}

// ---- Changing them. Callers hold the survey and have asked for the right.

/** One question the way a template keeps it. */
export type Kept = { type: string; prompt?: string; label?: string | null; is_required?: boolean; options?: unknown }

/** Puts questions at the end. */
export async function append(ctx: Context, activityId: number, items: Kept[]): Promise<void> {
  if (items.length === 0) return
  const last = await ctx.db
    .selectFrom('feedback_items')
    .select(({ fn }) => fn.max('position').as('position'))
    .where('activity_id', '=', activityId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  const now = new Date()
  await ctx.db
    .insertInto('feedback_items')
    .values(
      items.map(({ type, prompt = '', label = null, is_required = false, options }, i) => ({
        ...{ activity_id: activityId, type, prompt, label, is_required, created_at: now, updated_at: now },
        options: options ? JSON.stringify(options) : null,
        position: (last?.position ?? 0) + i + 1,
      })),
    )
    .execute()
}

/** itemId: null for a new one. The type of a question never changes. */
export async function saveItem(ctx: Context, activityId: number, itemId: number | null, form: ItemForm): Promise<void> {
  const { type, prompt, ...own } = form
  const { label = '', is_required = false, ...options } = own as Partial<Item>
  const item = { type, prompt, label: label || null, is_required, options: Object.keys(options).length > 0 ? options : null }
  if (itemId === null) return append(ctx, activityId, [item])

  const before = (await itemsOf(ctx, activityId)).find((one) => one.id === itemId && one.type === type) ?? missing()
  const kept = new Set(options.choices?.map(({ id }) => id))
  const gone = before.choices.filter(({ id }) => !kept.has(id))
  if (gone.length > 0) {
    const picked = (await pickedIn(ctx, activityId)).get(itemId) ?? []
    if (gone.some(({ id }) => picked.includes(id))) fieldErrors({ choices: 'People have picked this option, so it has to stay.' })
  }
  await ctx.db
    .updateTable('feedback_items')
    .set({ ...item, options: item.options && JSON.stringify(item.options), updated_at: new Date() })
    .where('id', '=', itemId)
    .execute()
}

export async function addPageBreak(ctx: Context, activityId: number): Promise<void> {
  const last = (await itemsOf(ctx, activityId)).at(-1)
  if (!last || last.type === 'page_break') fieldErrors({ type: 'Add a question before the page break.' })
  await append(ctx, activityId, [{ type: 'page_break' }])
}

/** One place up or down. Says where it stands now. */
export async function moveItem(ctx: Context, activityId: number, itemId: number, by: -1 | 1): Promise<{ place: number; of: number }> {
  const ids = (await itemsOf(ctx, activityId)).map(({ id }) => id)
  const from = ids.indexOf(itemId)
  if (from === -1) missing()
  const to = Math.max(0, Math.min(ids.length - 1, from + by))
  await sql`update feedback_items set position = place.n from unnest(${ids.toSpliced(from, 1).toSpliced(to, 0, itemId)}::bigint[]) with ordinality as place (id, n)
    where feedback_items.id = place.id`.execute(ctx.db)
  return { place: to + 1, of: ids.length }
}

/** Without itemId all of them. The answers people gave stay in the database. */
export async function deleteItems(ctx: Context, activityId: number, itemId?: number): Promise<void> {
  let items = ctx.db.updateTable('feedback_items').set({ deleted_at: new Date() }).where('activity_id', '=', activityId).where('deleted_at', 'is', null)
  if (itemId !== undefined) items = items.where('id', '=', itemId)
  const { numUpdatedRows } = await items.executeTakeFirstOrThrow()
  if (itemId !== undefined && numUpdatedRows === 0n) missing()
}

export async function copyItems(ctx: Context, from: number, to: number): Promise<void> {
  await sql`insert into feedback_items (activity_id, type, prompt, label, is_required, options, position, created_at, updated_at)
    select ${to}, type, prompt, label, is_required, options, position, ${new Date()}, ${new Date()} from feedback_items where activity_id = ${from} and deleted_at is null`.execute(
    ctx.db,
  )
}
