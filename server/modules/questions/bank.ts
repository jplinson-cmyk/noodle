import { type SqlBool, sql } from 'kysely'
import { letters, shorten, squish } from '../../../shared/questions.ts'
import type { BankFilter, CategoryInput } from '../../../shared/questions-pages.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import type { NewVersion } from './fields.ts'

/** The only writer of the question bank of a course. Everything takes the course, so that nothing of another one is found. */

// ---- Categories

export type Category = { id: number; parent_id: number | null; name: string; info: string | null; id_number: string | null; depth: number; count: number }

const siblings = (ctx: Context, courseId: number, parentId: number | null) =>
  ctx.db
    .selectFrom('question_categories')
    .where('course_id', '=', courseId)
    .where('parent_id', parentId === null ? 'is' : '=', parentId)

/** The category new questions go to until a teacher picks another. A bank always has one. */
export async function defaultFor(ctx: Context, courseId: number): Promise<number> {
  const first = (ctx: Context) => siblings(ctx, courseId, null).select('id').orderBy('position').orderBy('id').limit(1).executeTakeFirst()
  const known = await first(ctx)
  if (known) return known.id
  return inTransaction(ctx, async (ctx) => {
    // Two people can open a new bank at the same moment.
    const course = found(await ctx.db.selectFrom('courses').select('title').where('id', '=', courseId).forUpdate().executeTakeFirst())
    return (await first(ctx))?.id ?? (await addCategory(ctx, courseId, { parent_id: null, name: shorten(`Default for ${course.title}`, 190), info: null, id_number: null }))
  })
}

/** Every category of the course as an indented list: parents directly before their children. */
export async function tree(ctx: Context, courseId: number): Promise<Category[]> {
  await defaultFor(ctx, courseId)
  const rows = await ctx.db
    .selectFrom('question_categories as c')
    .select(['c.id', 'c.parent_id', 'c.name', 'c.info', 'c.id_number'])
    .select(sql<number>`(select count(*) from questions where category_id = c.id and deleted_at is null)`.as('count'))
    .where('c.course_id', '=', courseId)
    .orderBy('c.position')
    .orderBy('c.name')
    .orderBy('c.id')
    .execute()
  const inside = Map.groupBy(rows, (row) => row.parent_id)
  const list = (parentId: number | null, depth: number): Category[] => (inside.get(parentId) ?? []).flatMap((row) => [{ ...row, depth }, ...list(row.id, depth + 1)])
  return list(null, 0)
}

/** 404 for a category of another course. */
export const category = async (ctx: Context, courseId: number, id: number) =>
  found(await ctx.db.selectFrom('question_categories').select(['id', 'parent_id', 'name', 'info']).where('course_id', '=', courseId).where('id', '=', id).executeTakeFirst())

/** For .where(): in this category, or also in everything below it. */
export const isInside = (column: string, courseId: number, categoryId: number, subcategories: boolean) => sql<SqlBool>`${sql.ref(column)} = any(array(
  with recursive inside as (
    select id from question_categories where id = ${categoryId} and course_id = ${courseId}
    union select child.id from question_categories child join inside on child.parent_id = inside.id where ${subcategories}
  ) select id from inside))`

/**
 * Holds every category of the course until the transaction ends. Whoever changes the tree asks this first:
 * two changes at once could put categories inside each other, or move questions into one that goes.
 */
const holdTree = (ctx: Context, courseId: number) =>
  ctx.db.selectFrom('question_categories').select(['id', 'parent_id']).where('course_id', '=', courseId).orderBy('id').forUpdate().execute()

type CategoryValues = Omit<CategoryInput, 'info' | 'id_number'> & { info: string | null; id_number: string | null }

const lastPlace = (courseId: number, parentId: number | null) =>
  sql<number>`(select coalesce(max(position), 0) + 1 from question_categories where course_id = ${courseId} and parent_id is not distinct from ${parentId})`

export async function addCategory(ctx: Context, courseId: number, values: CategoryValues): Promise<number> {
  const now = new Date()
  const { id } = await ctx.db
    .insertInto('question_categories')
    .values({ ...values, course_id: courseId, position: lastPlace(courseId, values.parent_id), created_at: now, updated_at: now })
    .returning('id')
    .executeTakeFirstOrThrow()
  return id
}

/** id: null for a new one. A new category goes last, and so does one that moves to another parent. */
export async function saveCategory(ctx: Context, courseId: number, id: number | null, { info, id_number, ...rest }: CategoryInput): Promise<void> {
  const values = { ...rest, info: info || null, id_number: id_number || null }
  await inTransaction(ctx, async (ctx) => {
    const all = await holdTree(ctx, courseId)
    const parentOf = new Map(all.map((one) => [one.id, one.parent_id]))
    if (values.parent_id !== null && !parentOf.has(values.parent_id)) fieldErrors({ parent_id: 'Choose a category.' })
    if (id === null) return void (await addCategory(ctx, courseId, values))

    const before = found(all.find((one) => one.id === id))
    for (let above = values.parent_id; above !== null; above = parentOf.get(above) ?? null) if (above === id) fieldErrors({ parent_id: 'A category cannot go inside itself.' })
    await ctx.db
      .updateTable('question_categories')
      .set({ ...values, updated_at: new Date(), ...(before.parent_id !== values.parent_id && { position: lastPlace(courseId, values.parent_id) }) })
      .where('id', '=', id)
      .execute()
  })
}

/** One place up (-1) or down (1) among those beside it. */
export async function moveCategory(ctx: Context, courseId: number, id: number, by: -1 | 1): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await holdTree(ctx, courseId)
    const { parent_id } = await category(ctx, courseId, id)
    const ids = (await siblings(ctx, courseId, parent_id).select('id').orderBy('position').orderBy('name').orderBy('id').execute()).map((one) => one.id)
    const from = ids.indexOf(id)
    ids.splice(from, 1)
    ids.splice(Math.max(0, from + by), 0, id)
    await sql`update question_categories set position = place.number from unnest(${ids}::bigint[]) with ordinality as place (id, number) where question_categories.id = place.id`.execute(
      ctx.db,
    )
  })
}

/** Questions, and random slots that draw from it, move to the target. Subcategories move up one level. */
export async function deleteCategory(ctx: Context, courseId: number, id: number, targetId: number): Promise<void> {
  if (id === targetId) fieldErrors({ target: 'Choose another category.' })
  await inTransaction(ctx, async (ctx) => {
    await holdTree(ctx, courseId)
    const { parent_id } = await category(ctx, courseId, id)
    await category(ctx, courseId, targetId)
    // Deleted questions, too: they can still stand in a quiz.
    await ctx.db.updateTable('questions').set({ category_id: targetId }).where('category_id', '=', id).execute()
    await ctx.db.updateTable('quiz_slots').set({ random_category_id: targetId }).where('random_category_id', '=', id).execute()
    await ctx.db.updateTable('question_categories').set({ parent_id }).where('parent_id', '=', id).execute()
    await ctx.db.deleteFrom('question_categories').where('id', '=', id).execute()
  })
}

// ---- Questions

/** Every question in the bank of this course, with its category as c. */
const questions = (ctx: Context, courseId: number) =>
  ctx.db.selectFrom('questions as q').innerJoin('question_categories as c', 'c.id', 'q.category_id').where('c.course_id', '=', courseId).where('q.deleted_at', 'is', null)

/** The same with the latest version as v. */
const withLatest = (ctx: Context, courseId: number) =>
  questions(ctx, courseId).innerJoinLateral(
    (eb) => eb.selectFrom('question_versions').selectAll().whereRef('question_id', '=', 'q.id').orderBy('number', 'desc').limit(1).as('v'),
    (join) => join.onTrue(),
  )

/** 404 for a question of another course, or a deleted one. */
export const question = async (ctx: Context, courseId: number, id: number) =>
  found(await questions(ctx, courseId).select(['q.id', 'q.type', 'q.status', 'q.category_id', 'q.id_number']).where('q.id', '=', id).executeTakeFirst())

/** One version, or the latest. */
export async function version(ctx: Context, questionId: number, number: number | null = null) {
  let query = ctx.db.selectFrom('question_versions').selectAll().where('question_id', '=', questionId).orderBy('number', 'desc').limit(1)
  // Compared as bigint, because PostgreSQL stops with an error at a number too big for the column.
  if (number !== null) query = query.where('number', '=', sql<number>`${number}::bigint`)
  return found(await query.executeTakeFirst())
}

export type NewQuestion = { category_id: number; version: NewVersion; status?: string; id_number?: string | null; tags?: string[] }

const json = (value: object | null) => (value === null ? null : JSON.stringify(value))
const versionRow = ({ content, answer_key, ...version }: NewVersion) => ({ ...version, content: json(content), answer_key: json(answer_key) })

/** Writes new questions, however many, and gives their ids in the same order. */
export async function add(ctx: Context, all: NewQuestion[], by: number | null = ctx.user?.id ?? null): Promise<number[]> {
  const now = new Date()
  const times = { created_by: by, created_at: now, updated_at: now }
  const ids: number[] = []
  await inTransaction(ctx, async (ctx) => {
    // A statement takes 65,535 values.
    for (let start = 0; start < all.length; start += 1000) {
      const some = all.slice(start, start + 1000)
      const made = await ctx.db
        .insertInto('questions')
        .values(some.map(({ category_id, version, status = 'ready', id_number = null }) => ({ category_id, status, id_number, type: version.type, ...times })))
        .returning('id')
        .execute()
      const id = (index: number) => (made[index] as { id: number }).id
      await ctx.db
        .insertInto('question_versions')
        .values(some.map(({ version }, index) => ({ ...versionRow(version), question_id: id(index), number: 1, ...times })))
        .execute()
      const tags = some.flatMap(({ tags = [] }, index) => cleanTags(tags).map((tag) => ({ question_id: id(index), tag })))
      for (let first = 0; first < tags.length; first += 10_000)
        await ctx.db
          .insertInto('question_tags')
          .values(tags.slice(first, first + 10_000))
          .execute()
      ids.push(...made.map((one) => one.id))
    }
  })
  return ids
}

/** Saves a question as a new version. Attempts already started keep the version they froze. */
export async function change(ctx: PersonContext, id: number, { version, tags = [], ...values }: NewQuestion): Promise<void> {
  const now = new Date()
  await inTransaction(ctx, async (ctx) => {
    // This also holds the question, so two people who save at once get two numbers.
    await ctx.db
      .updateTable('questions')
      .set({ ...values, type: version.type, updated_at: now })
      .where('id', '=', id)
      .execute()
    const { last } = await ctx.db.selectFrom('question_versions').select(sql<number>`max(number)`.as('last')).where('question_id', '=', id).executeTakeFirstOrThrow()
    await ctx.db
      .insertInto('question_versions')
      .values({ ...versionRow(version), question_id: id, number: last + 1, created_by: ctx.user.id, created_at: now, updated_at: now })
      .execute()
    await setTags(ctx, id, tags)
  })
}

/** A copy of the latest version in the same category, with the same tags. */
export async function duplicate(ctx: PersonContext, courseId: number, id: number): Promise<void> {
  const { category_id, status, id_number } = await question(ctx, courseId, id)
  const { type, name, text, default_mark, general_feedback, content, answer_key } = (await version(ctx, id)) as Omit<Awaited<ReturnType<typeof version>>, keyof NewVersion> &
    NewVersion
  const copy = { type, name: `${shorten(name, 240)} (copy)`, text, default_mark, general_feedback, content, answer_key }
  await add(ctx, [{ category_id, status, id_number, version: copy, tags: await tagsOf(ctx, id) }])
}

/** Small letters, single spaces, 60 letters, each once. */
export const cleanTags = (tags: string[]): string[] => [...new Set(tags.map((tag) => letters(squish(tag).toLowerCase(), 60)))].filter(Boolean)
export const tagsIn = (commas: string): string[] => cleanTags(commas.split(','))

export async function setTags(ctx: Context, id: number, tags: string[]): Promise<void> {
  const wanted = cleanTags(tags)
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.deleteFrom('question_tags').where('question_id', '=', id).where(sql<SqlBool>`tag <> all(${wanted}::text[])`).execute()
    if (wanted.length === 0) return
    await ctx.db
      .insertInto('question_tags')
      .values(wanted.map((tag) => ({ question_id: id, tag })))
      .onConflict((conflict) => conflict.doNothing())
      .execute()
  })
}

export const tagsOf = async (ctx: Context, id: number): Promise<string[]> =>
  (await ctx.db.selectFrom('question_tags').select('tag').where('question_id', '=', id).orderBy('id').execute()).map((one) => one.tag)

/** Every tag in use in this course. */
export const tagsInUse = async (ctx: Context, courseId: number): Promise<string[]> =>
  (await questions(ctx, courseId).innerJoin('question_tags', 'question_tags.question_id', 'q.id').select('tag').distinct().orderBy('tag').execute()).map((one) => one.tag)

/** Whoever wrote a question of this course. */
export const creators = (ctx: Context, courseId: number) =>
  questions(ctx, courseId).innerJoin('users', 'users.id', 'q.created_by').select(['users.id', 'users.name']).distinct().orderBy('users.name').orderBy('users.id').execute()

/** Changes or deletes the questions of this course among these, and says how many there were. */
export async function changeAll(ctx: Context, courseId: number, ids: number[], values: { status?: string; category_id?: number; deleted_at?: Date }): Promise<number> {
  const { numUpdatedRows } = await ctx.db
    .updateTable('questions')
    .set({ ...values, updated_at: new Date() })
    .where('id', '=', oneOf(ids))
    .where('deleted_at', 'is', null)
    .where('category_id', 'in', (eb) => eb.selectFrom('question_categories').select('id').where('course_id', '=', courseId))
    .executeTakeFirst()
  return Number(numUpdatedRows)
}

// ---- Lists

const perPage = 25

/** For .where(): these words in the name or the text of the latest version. */
const says = (words: string) => {
  const holds = (column: string) => contains<any>(column as never, words)
  return ((eb: any) => eb.or([holds('v.name')(eb), holds('v.text')(eb)])) as never
}

/** One page of the bank with everything its table shows. */
export async function list(ctx: Context, courseId: number, categoryId: number, filter: BankFilter) {
  const { sub, type, tag, state, creator, sort, desc, page } = filter
  let query = withLatest(ctx, courseId).where(isInside('q.category_id', courseId, categoryId, sub))
  if (filter.search !== '') query = query.where(says(filter.search))
  // One entry in the menu stands for both kinds of multiple choice.
  if (type !== '') query = query.where('q.type', 'in', type === 'single_choice' ? ['single_choice', 'multiple_choice'] : [type])
  if (tag !== '') query = query.where((eb) => eb.exists(eb.selectFrom('question_tags').select('id').whereRef('question_id', '=', 'q.id').where('tag', '=', tag)))
  if (state !== '') query = query.where('q.status', '=', state)
  if (creator !== null) query = query.where('q.created_by', '=', creator)

  const { total } = await query.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const last = Math.max(1, Math.ceil(total / perPage))
  const direction = desc ? 'desc' : 'asc'
  const rows = await query
    .leftJoin('users as creator', 'creator.id', 'q.created_by')
    .leftJoin('users as editor', 'editor.id', 'v.created_by')
    .select(['q.id', 'q.type', 'q.status', 'q.id_number', 'q.created_at', 'q.updated_at', 'v.name', 'v.number as version', 'creator.name as creator', 'editor.name as editor'])
    .select([
      // A question can hold a whole text, and the list shows its first line.
      sql<string>`left(v.text, 1000)`.as('text'),
      sql<string[]>`array(select tag from question_tags where question_id = q.id order by id)`.as('tags'),
      sql<number>`(select count(distinct activity_id) from quiz_slots where question_id = q.id)`.as('quizzes'),
      sql<Date | null>`(select max(created_at) from quiz_answers where question_id = q.id)`.as('last_used_at'),
    ])
    .orderBy(sort === 'name' ? 'v.name' : `q.${sort}`, direction)
    .orderBy('q.id', direction)
    .limit(perPage)
    .offset((Math.min(page, last) - 1) * perPage)
    .execute()
  return { total, page: Math.min(page, last), pages: last, rows: rows.map((row) => ({ ...row, text: shorten(row.text, 100) })) }
}

const mostInDialog = 100

/** Ready questions of a category for the dialog of a quiz, the newest first. Search finds the rest. */
export async function offered(ctx: Context, courseId: number, categoryId: number, sub: boolean, search: string) {
  let query = withLatest(ctx, courseId)
    .where('q.status', '=', 'ready')
    .where(isInside('q.category_id', courseId, categoryId, sub))
  if (search !== '') query = query.where(says(search))
  const rows = await query
    .select(['q.id', 'v.type', 'v.name', sql<string>`left(v.text, 1000)`.as('text')])
    .orderBy('q.id', 'desc')
    .limit(mostInDialog)
    .execute()
  return rows.map((row) => ({ ...row, text: shorten(row.text, 100) }))
}

/** Every question of a category with all of its latest version, for a file. */
export const whole = (ctx: Context, courseId: number, categoryId: number, sub: boolean) =>
  withLatest(ctx, courseId)
    .where(isInside('q.category_id', courseId, categoryId, sub))
    .select(['q.category_id', 'q.id_number', 'v.type', 'v.name', 'v.text', 'v.default_mark', 'v.general_feedback', 'v.content', 'v.answer_key'])
    .select(sql<string[]>`array(select tag from question_tags where question_id = q.id order by id)`.as('tags'))
    .orderBy('q.category_id')
    .orderBy('q.id')
    .execute()

/** Every version of a question, the newest first. */
export async function history(ctx: Context, id: number) {
  const rows = await ctx.db
    .selectFrom('question_versions as v')
    .leftJoin('users', 'users.id', 'v.created_by')
    .select(['v.number', 'v.name', 'v.created_at', 'users.name as creator', sql<string>`left(v.text, 1000)`.as('text')])
    .where('v.question_id', '=', id)
    .orderBy('v.number', 'desc')
    .execute()
  return rows.map((row) => ({ ...row, text: shorten(row.text, 160) }))
}
