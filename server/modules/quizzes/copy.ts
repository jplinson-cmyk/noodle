import { sql } from 'kysely'
import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { drawable } from './draw.ts'

/** Copies the sections, questions and overall feedback of a quiz into one that has nothing yet. In another course the questions go into the bank of that course. */
export async function copyContents(ctx: Context, from: Activity, to: Activity): Promise<void> {
  const { db } = ctx
  const now = { created_at: new Date(), updated_at: new Date() }
  const [sections, slots] = await Promise.all([
    db.selectFrom('quiz_sections').select(['id', 'heading', 'position', 'shuffle']).where('activity_id', '=', from.id).orderBy('position').execute(),
    db.selectFrom('quiz_slots').selectAll().where('activity_id', '=', from.id).orderBy('position').execute(),
  ])

  await db.deleteFrom('quiz_sections').where('activity_id', '=', to.id).execute()
  if (sections.length > 0) {
    await db
      .insertInto('quiz_sections')
      .values(sections.map(({ id, ...section }) => ({ ...section, ...now, activity_id: to.id })))
      .execute()
  }
  const places = await db.selectFrom('quiz_sections').select(['id', 'position']).where('activity_id', '=', to.id).execute()
  const sectionOf = (id: number) => places.find((place) => place.position === sections.find((section) => section.id === id)?.position)?.id

  const elsewhere = from.course_id === to.course_id ? null : await copyBank(ctx, from, to)
  const rows = slots.flatMap(({ id, ...slot }) => {
    const section_id = sectionOf(slot.section_id)
    const theirs = elsewhere ? elsewhere.get(id) : {}
    if (section_id === undefined || !theirs) return []
    return { ...slot, ...now, activity_id: to.id, section_id, random_tags: slot.random_tags === null ? null : JSON.stringify(slot.random_tags), ...theirs }
  })
  if (rows.length > 0) await db.insertInto('quiz_slots').values(rows).execute()
}

type Theirs = { question_id: number; version: null } | { random_category_id: number }

/** What each slot points at in the other course: copies of its questions, in categories with the same names. */
async function copyBank(ctx: Context, from: Activity, to: Activity): Promise<Map<number, Theirs>> {
  const slots = await ctx.db.selectFrom('quiz_slots').selectAll().where('activity_id', '=', from.id).execute()
  const pools = new Map<number, number[]>()
  for (const slot of slots) {
    if (slot.question_id !== null) continue
    pools.set(slot.id, await drawable(ctx, from.course_id, slot.random_category_id, slot.random_subcategories, (slot.random_tags as string[] | null) ?? []))
  }
  // A random slot brings everything it can draw, with the newest version.
  const wanted = [
    ...slots.flatMap((slot) => (slot.question_id === null ? [] : [{ id: slot.question_id, version: slot.version }])),
    ...[...pools.values()].flat().map((id) => ({ id, version: null })),
  ]
  const versions = await ctx.db
    .selectFrom('question_versions as v')
    .innerJoin('questions', 'questions.id', 'v.question_id')
    .innerJoin('question_categories as category', 'category.id', 'questions.category_id')
    .selectAll('v')
    .select(['questions.type as question_type', 'questions.status', 'questions.id_number', 'category.name as category', 'category.info'])
    .select(sql<number>`(select max(number) from question_versions where question_id = v.question_id)`.as('newest'))
    .where('v.question_id', '=', oneOf(wanted.map((one) => one.id)))
    .execute()
  const chosen = versions.filter((row) => wanted.some((one) => one.id === row.question_id && (one.version ?? row.newest) === row.number))

  const pooled = await ctx.db
    .selectFrom('question_categories')
    .select(['id', 'name as category', 'info'])
    .where('id', '=', oneOf(slots.flatMap((slot) => slot.random_category_id ?? [])))
    .execute()
  const categories = await categoriesLike(ctx, to.course_id, [...chosen, ...pooled])
  const copies = await copyVersions(ctx, chosen, (row) => categories.get(row.category) as number)

  const theirs = new Map<number, Theirs>()
  for (const slot of slots) {
    const id = chosen.find((row) => row.question_id === slot.question_id && (slot.version ?? row.newest) === row.number)?.id
    const copy = id && copies.get(id)
    if (copy) theirs.set(slot.id, { question_id: copy, version: null })
    const category = pooled.find((one) => one.id === slot.random_category_id)?.category
    if (slot.question_id !== null || category === undefined) continue
    const random_category_id = categories.get(category) as number
    theirs.set(slot.id, { random_category_id })
    if (slot.random_subcategories)
      await putBelow(ctx, to.course_id, random_category_id, new Set(chosen.filter((row) => pools.get(slot.id)?.includes(row.question_id)).map((row) => row.category)))
  }
  return theirs
}

async function categoriesLike(ctx: Context, courseId: number, wanted: { category: string; info: string | null }[]): Promise<Map<string, number>> {
  const read = async () => {
    const rows = await ctx.db.selectFrom('question_categories').select(['id', 'name']).where('course_id', '=', courseId).orderBy('id', 'desc').execute()
    return new Map(rows.map((row) => [row.name, row.id]))
  }
  const known = await read()
  const fresh = new Map(wanted.filter((one) => !known.has(one.category)).map((one) => [one.category, one.info]))
  if (fresh.size === 0) return known
  await ctx.db
    .insertInto('question_categories')
    .values([...fresh].map(([name, info]) => ({ course_id: courseId, name, info, created_at: new Date(), updated_at: new Date() })))
    .execute()
  return read()
}

/** Copies of subcategories stand next to the category of a random slot. Below it, everything is in its reach. */
async function putBelow(ctx: Context, courseId: number, categoryId: number, names: Set<string>): Promise<void> {
  await ctx.db
    .updateTable('question_categories')
    .set({ parent_id: categoryId })
    .where('course_id', '=', courseId)
    .where('parent_id', 'is', null)
    .where('id', '<>', categoryId)
    .where('name', '=', sql<string>`any(${[...names]}::text[])`)
    .execute()
}

type VersionRow = {
  id: number
  question_id: number
  type: string
  name: string
  text: string
  default_mark: number
  general_feedback: string | null
  content: unknown
  answer_key: unknown
  question_type: string
  status: string
  id_number: string | null
}

/** A new question for each of these versions, by the id of the version. */
async function copyVersions<Row extends VersionRow>(ctx: Context, versions: Row[], categoryOf: (row: Row) => number): Promise<Map<number, number>> {
  if (versions.length === 0) return new Map()
  const now = { created_at: new Date(), updated_at: new Date() }
  const { rows: ids } = await sql<{ id: number }>`select nextval(pg_get_serial_sequence('questions', 'id')) as id from generate_series(1, ${versions.length}::int)`.execute(ctx.db)
  const copies = new Map(versions.map((version, index) => [version.id, ids[index]?.id as number]))
  const copyOf = (version: Row) => copies.get(version.id) as number

  await ctx.db
    .insertInto('questions')
    .values(versions.map((row) => ({ id: copyOf(row), category_id: categoryOf(row), type: row.question_type, status: row.status, id_number: row.id_number, ...now })))
    .execute()
  await ctx.db
    .insertInto('question_versions')
    .values(
      versions.map((row) => ({
        question_id: copyOf(row),
        number: 1,
        type: row.type,
        name: row.name,
        text: row.text,
        default_mark: row.default_mark,
        general_feedback: row.general_feedback,
        content: row.content === null ? null : JSON.stringify(row.content),
        answer_key: row.answer_key === null ? null : JSON.stringify(row.answer_key),
        ...now,
      })),
    )
    .execute()
  const tags = await ctx.db
    .selectFrom('question_tags')
    .select(['question_id', 'tag'])
    .where('question_id', '=', oneOf(versions.map((row) => row.question_id)))
    .execute()
  const copied = versions.flatMap((row) => tags.filter((one) => one.question_id === row.question_id).map(({ tag }) => ({ question_id: copyOf(row), tag })))
  if (copied.length > 0) await ctx.db.insertInto('question_tags').values(copied).execute()
  return copies
}
