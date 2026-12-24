import { type Selectable, sql } from 'kysely'
import { type GlossaryWord, inHtml, squish } from '../../../shared/knowledge-text.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, course as courseRights, isYes, activity as rights } from '../../rights/index.ts'

export type Glossary = Selectable<DB['glossaries']>
/** One glossary as somebody opens it. staff: teachers and assistants. */
export type Place = { activity: Activity; glossary: Glossary; staff: boolean }

/** change: nobody else changes anything here until the transaction ends, so the same concept cannot come in twice at once. */
export async function openGlossary(ctx: Context, activityId: number, change = false): Promise<Place> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'glossary') missing()
  allow(await rights.view(ctx, activity))
  const glossary = await ctx.db
    .selectFrom('glossaries')
    .selectAll()
    .where('activity_id', '=', activityId)
    .$if(change, (query) => query.forUpdate())
    .executeTakeFirst()
  return { activity, glossary: found(glossary), staff: await rights.marksIn(ctx, activityId) }
}

/** For the categories and the spreadsheet. */
export async function openToTeacher(ctx: Context, activityId: number, change = false): Promise<Place> {
  const place = await openGlossary(ctx, activityId, change)
  allow(await rights.update(ctx, place.activity))
  return place
}

// ---- Categories

export const readCategories = (ctx: Context, activityId: number) =>
  ctx.db.selectFrom('glossary_categories').select(['id', 'name']).where('activity_id', '=', activityId).orderBy('name').orderBy('id').execute()

export async function addCategories(ctx: Context, activityId: number, names: string[]) {
  const now = new Date()
  return ctx.db
    .insertInto('glossary_categories')
    .values(names.map((name) => ({ activity_id: activityId, name, created_at: now, updated_at: now })))
    .returning(['id', 'name'])
    .execute()
}

/** With the number of their entries. */
export const countedCategories = (ctx: Context, activityId: number) =>
  ctx.db
    .selectFrom('glossary_categories')
    .select((eb) => [
      'id',
      'name',
      eb
        .selectFrom('glossary_category_entry')
        .innerJoin('glossary_entries', 'glossary_entries.id', 'glossary_entry_id')
        .select((count) => count.fn.countAll<number>().as('number'))
        .whereRef('glossary_category_id', '=', 'glossary_categories.id')
        .where('glossary_entries.deleted_at', 'is', null)
        .$asScalar()
        .$notNull()
        .as('entries'),
    ])
    .where('activity_id', '=', activityId)
    .orderBy('name')
    .orderBy('id')
    .execute()

/** Adds a category, or gives the one with this id another name. */
export function saveCategory(ctx: Context, activityId: number, id: number | null, name: string): Promise<void> {
  return inTransaction(ctx, async (ctx) => {
    await openToTeacher(ctx, activityId, true)
    const categories = await readCategories(ctx, activityId)
    if (id !== null) found(categories.find((one) => one.id === id))
    if (categories.some((one) => one.name === name && one.id !== id)) fieldErrors({ name: 'There is a category with this name already.' })
    if (id === null) await addCategories(ctx, activityId, [name])
    else await ctx.db.updateTable('glossary_categories').set({ name, updated_at: new Date() }).where('id', '=', id).execute()
  })
}

/** The entries stay; only the label goes. */
export function removeCategory(ctx: Context, activityId: number, id: number): Promise<void> {
  return inTransaction(ctx, async (ctx) => {
    await openToTeacher(ctx, activityId, true)
    found((await readCategories(ctx, activityId)).find((one) => one.id === id))
    await ctx.db.deleteFrom('glossary_category_entry').where('glossary_category_id', '=', id).execute()
    await ctx.db.deleteFrom('glossary_categories').where('id', '=', id).execute()
  })
}

// ---- Links to entries in the text of the course

/**
 * The words this person can be led to, longest first, for linkWords(). Asked once for a course; entries of a glossary they
 * cannot open are not among them.
 * shortcut: every linked word of the course goes to the browser, look for them on the server when a course has tens of thousands.
 */
export async function wordsOf(ctx: Context, courseId: number): Promise<GlossaryWord[]> {
  const course = found(await findCourse(ctx, courseId))
  allow(await courseRights.view(ctx, course))
  const glossaries = await ctx.db.selectFrom('activities').selectAll().where('course_id', '=', courseId).where('type', '=', 'glossary').where('deleted_at', 'is', null).execute()
  const open = await Promise.all(glossaries.map(async (activity) => isYes(await rights.view(ctx, activity))))
  const ids = glossaries.filter((_, index) => open[index]).map((activity) => activity.id)
  if (ids.length === 0) return []

  const { rows } = await sql<{ entry: number; activity: number; name: string; exact: boolean; whole: boolean }>`
    select entries.id as entry, activity_id as activity, words.name, is_case_sensitive as exact, is_whole_word as whole
    from glossary_entries entries
    cross join lateral (select entries.concept as name union all select name from glossary_aliases where glossary_entry_id = entries.id) words
    where activity_id = ${oneOf(ids)} and is_linked and is_approved and deleted_at is null
    order by length(words.name) desc, entries.id`.execute(ctx.db)
  return rows.map((row) => ({ ...row, name: inHtml(squish(row.name)) }))
}
