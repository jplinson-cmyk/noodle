import { sql } from 'kysely'
import type { RandomInput } from '../../../shared/questions-pages.ts'
import type { Activity } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { drawable } from '../quizzes/draw.ts'
import { category } from './bank.ts'

/** The only writer of what a quiz contains: sections, pages and slots. Changes reach new attempts only. */

type Quiz = Pick<Activity, 'id' | 'course_id'>
type Slot = { id: number; section_id: number; page: number }

/** Two teachers who change the same quiz wait for each other, so that no place or page is given twice. */
async function changing<Result>(ctx: Context, quiz: Quiz, work: (ctx: Context, slots: Slot[]) => Promise<Result>): Promise<Result> {
  return inTransaction(ctx, async (ctx) => {
    found(await ctx.db.selectFrom('quizzes').select('activity_id').where('activity_id', '=', quiz.id).forUpdate().executeTakeFirst())
    return work(ctx, await ctx.db.selectFrom('quiz_slots').select(['id', 'section_id', 'page']).where('activity_id', '=', quiz.id).orderBy('position').orderBy('id').execute())
  })
}

/** Saves the slots in this order. Pages count up from 1 without holes, and a section always starts on a new page. */
async function write(ctx: Context, slots: Slot[]): Promise<void> {
  const pages: number[] = []
  for (const [index, slot] of slots.entries()) {
    const before = slots[index - 1]
    const page = pages.at(-1) ?? 1
    pages.push(before && (before.page !== slot.page || before.section_id !== slot.section_id) ? page + 1 : page)
  }
  await sql`update quiz_slots set position = place.position, page = place.page, section_id = place.section, updated_at = ${new Date()}::timestamp
    from unnest(${slots.map((slot) => slot.id)}::bigint[], ${pages}::int[], ${slots.map((slot) => slot.section_id)}::bigint[]) with ordinality as place (id, page, section, position)
    where quiz_slots.id = place.id`.execute(ctx.db)
}

/** A slot of this quiz, or a 404. */
export const slot = async (ctx: Context, quiz: Quiz, id: number) =>
  found(await ctx.db.selectFrom('quiz_slots').selectAll().where('activity_id', '=', quiz.id).where('id', '=', id).executeTakeFirst())

const placeOf = (slots: Slot[], id: number): number => {
  const place = slots.findIndex((slot) => slot.id === id)
  return found(place < 0 ? null : { place }).place
}

export async function changeSlot(ctx: Context, quiz: Quiz, id: number, values: { mark?: number; version?: number | null }): Promise<void> {
  await slot(ctx, quiz, id)
  await ctx.db
    .updateTable('quiz_slots')
    .set({ ...values, updated_at: new Date() })
    .where('id', '=', id)
    .execute()
}

// ---- Adding and removing

type NewSlot = { mark: number; question_id: number } | { mark: number; random_category_id: number; random_subcategories: boolean; random_tags: string | null }

/** At the end of a page, or at the very end when no page is given. */
async function insert(ctx: Context, quiz: Quiz, rows: NewSlot[], page: number | null): Promise<void> {
  if (rows.length === 0) return
  await changing(ctx, quiz, async (ctx, slots) => {
    const { questions_per_page: perPage } = await ctx.db.selectFrom('quizzes').select('questions_per_page').where('activity_id', '=', quiz.id).executeTakeFirstOrThrow()
    const after = page === null ? slots.at(-1) : slots.findLast((slot) => slot.page <= page)
    const section = after?.section_id ?? (await sectionsOf(ctx, quiz))[0]?.id
    let current = after?.page ?? 1
    let onPage = slots.filter((slot) => slot.page === current).length
    const places = rows.map(() => {
      // Added to a chosen page they stay on it. Added at the end they fill pages as the quiz settings say.
      if (page === null && perPage > 0 && onPage >= perPage) {
        current++
        onPage = 0
      }
      onPage++
      return { section_id: section as number, page: current }
    })
    const now = new Date()
    const ids = await ctx.db
      .insertInto('quiz_slots')
      .values(rows.map((row, index) => ({ ...row, ...(places[index] as (typeof places)[number]), activity_id: quiz.id, position: 0, created_at: now, updated_at: now })))
      .returning('id')
      .execute()
    slots.splice(after ? slots.indexOf(after) + 1 : 0, 0, ...ids.map(({ id }, index) => ({ id, ...(places[index] as (typeof places)[number]) })))
    await write(ctx, slots)
  })
}

/** Ready questions of this course that the quiz does not have yet, in this order. Gives how many there were. */
export const add = (ctx: Context, quiz: Quiz, questionIds: number[], page: number | null = null): Promise<number> =>
  changing(ctx, quiz, async (ctx) => {
    const rows = await ctx.db
      .selectFrom('questions as q')
      .innerJoin('question_categories as c', 'c.id', 'q.category_id')
      .select([
        'q.id',
        sql<number>`(select case when type = 'description' then 0 else default_mark end from question_versions where question_id = q.id order by number desc limit 1)`.as('mark'),
      ])
      .where('c.course_id', '=', quiz.course_id)
      .where('q.status', '=', 'ready')
      .where('q.deleted_at', 'is', null)
      .where('q.id', '=', oneOf(questionIds))
      .where(({ not, exists, selectFrom }) => not(exists(selectFrom('quiz_slots').select('id').where('activity_id', '=', quiz.id).whereRef('question_id', '=', 'q.id'))))
      .execute()
    rows.sort((one, other) => questionIds.indexOf(one.id) - questionIds.indexOf(other.id))
    const slots = rows.map(({ id, mark }) => ({ question_id: id, mark }))
    await insert(ctx, quiz, slots, page)
    return rows.length
  })

type Pool = Pick<RandomInput, 'category_id' | 'subcategories' | 'tags'>
const randomValues = ({ category_id, subcategories, tags }: Pool) => ({
  random_category_id: category_id,
  random_subcategories: subcategories,
  random_tags: tags.length > 0 ? JSON.stringify(tags) : null,
})

export async function addRandom(ctx: Context, quiz: Quiz, { count, ...pool }: RandomInput, page: number | null = null): Promise<void> {
  await category(ctx, quiz.course_id, pool.category_id)
  await changing(ctx, quiz, async (ctx) => {
    const left = await leftIn(ctx, quiz, pool)
    if (count > left) {
      fieldErrors({
        count:
          left === 0
            ? 'No ready question is left to draw here.'
            : left === 1
              ? 'Only 1 ready question is left to draw here.'
              : `Only ${left} ready questions are left to draw here.`,
      })
    }
    await insert(ctx, quiz, Array<NewSlot>(count).fill({ ...randomValues(pool), mark: 1 }), page)
  })
}

export async function changeRandom(ctx: Context, quiz: Quiz, id: number, pool: Pool): Promise<void> {
  const { random_category_id } = await slot(ctx, quiz, id)
  found(random_category_id)
  await category(ctx, quiz.course_id, pool.category_id)
  await ctx.db
    .updateTable('quiz_slots')
    .set({ ...randomValues(pool), updated_at: new Date() })
    .where('id', '=', id)
    .execute()
}

/**
 * How many questions a random question of this kind can still draw: a quiz never asks the same one twice. except: the slot that is being changed.
 * shortcut: random questions from an overlapping category are not counted, problem() of the quizzes warns about those.
 */
export async function leftIn(ctx: Context, quiz: Quiz, { category_id, subcategories, tags }: Pool, except: number | null = null): Promise<number> {
  const [ready, slots] = await Promise.all([
    drawable(ctx, quiz.course_id, category_id, subcategories, tags),
    ctx.db.selectFrom('quiz_slots').select(['id', 'question_id', 'random_category_id', 'random_subcategories', 'random_tags']).where('activity_id', '=', quiz.id).execute(),
  ])
  const others = slots.filter((slot) => slot.id !== except)
  const fixed = new Set(others.map((slot) => slot.question_id))
  const same = others.filter(
    (slot) => slot.random_category_id === category_id && slot.random_subcategories === subcategories && JSON.stringify(slot.random_tags ?? []) === JSON.stringify(tags),
  )
  return Math.max(0, ready.filter((id) => !fixed.has(id)).length - same.length)
}

/** Slots of another quiz are ignored. */
export async function remove(ctx: Context, quiz: Quiz, ids: number[]): Promise<number> {
  return changing(ctx, quiz, async (ctx, slots) => {
    const staying = slots.filter((slot) => !ids.includes(slot.id))
    await ctx.db.deleteFrom('quiz_slots').where('activity_id', '=', quiz.id).where('id', '=', oneOf(ids)).execute()
    await write(ctx, staying)
    return slots.length - staying.length
  })
}

// ---- Order and pages

/** Puts a slot directly before or after another one, in its section and on its page. */
const place = (slots: Slot[], moving: Slot, beside: Slot, before: boolean): Slot[] => {
  const others = slots.filter((slot) => slot !== moving)
  others.splice(others.indexOf(beside) + (before ? 0 : 1), 0, { ...moving, section_id: beside.section_id, page: beside.page })
  return others
}

/** One step up (-1) or down (1). */
export const move = (ctx: Context, quiz: Quiz, id: number, by: -1 | 1): Promise<void> =>
  changing(ctx, quiz, async (ctx, slots) => {
    const from = placeOf(slots, id)
    const [moving, beside] = [slots[from] as Slot, slots[from + by]]
    // Onto the page of its neighbour first, past the neighbour with the next press.
    if (beside) await write(ctx, place(slots, moving, beside, by < 0 === (beside.page === moving.page)))
  })

/** After a drag. to counts from 0 on that page. */
export const drop = (ctx: Context, quiz: Quiz, id: number, page: number, to: number): Promise<void> =>
  changing(ctx, quiz, async (ctx, slots) => {
    const moving = slots[placeOf(slots, id)] as Slot
    const others = slots.filter((slot) => slot.page === page && slot !== moving)
    const beside = others[to] ?? others.at(-1)
    if (beside) await write(ctx, place(slots, moving, beside, to < others.length))
  })

/** Adds or removes the page break before this slot. */
export const toggleBreak = (ctx: Context, quiz: Quiz, id: number): Promise<void> => changing(ctx, quiz, (ctx, slots) => write(ctx, withBreak(slots, placeOf(slots, id))))

function withBreak(slots: Slot[], from: number): Slot[] {
  const before = slots[from - 1]
  if (!before) return slots
  const by = before.page === slots[from]?.page ? 1 : -1
  return slots.map((slot, index) => (index < from ? slot : { ...slot, page: slot.page + by }))
}

/** Spreads the questions over pages again. 0: everything on one page. */
export const repaginate = (ctx: Context, quiz: Quiz, perPage: number): Promise<void> =>
  changing(ctx, quiz, async (ctx, slots) => {
    await ctx.db.updateTable('quizzes').set({ questions_per_page: perPage, updated_at: new Date() }).where('activity_id', '=', quiz.id).execute()
    // Counted from the start of each section, because a section starts on a new page.
    const start = (slot: Slot) => slots.findIndex((one) => one.section_id === slot.section_id)
    await write(
      ctx,
      slots.map((slot, index) => ({ ...slot, page: perPage === 0 ? 1 : Math.floor((index - start(slot)) / perPage) + 1 })),
    )
  })

// ---- Sections

export const sectionsOf = (ctx: Context, quiz: Quiz) =>
  ctx.db.selectFrom('quiz_sections').select(['id', 'heading', 'shuffle', 'position']).where('activity_id', '=', quiz.id).orderBy('position').orderBy('id').execute()

/** A new section that starts with the first question of this page. */
export const addSection = (ctx: Context, quiz: Quiz, page: number): Promise<{ id: number } | { problem: string }> =>
  changing(ctx, quiz, async (ctx, slots) => {
    const from = slots.findIndex((slot) => slot.page === page)
    const first = found(slots[from])
    const before = slots[from - 1]
    if (!before || before.section_id !== first.section_id) return { problem: 'A section already starts at this question.' }

    const above = found((await sectionsOf(ctx, quiz)).find((section) => section.id === first.section_id))
    const now = new Date()
    await ctx.db
      .updateTable('quiz_sections')
      .set((eb) => ({ position: eb('position', '+', 1) }))
      .where('activity_id', '=', quiz.id)
      .where('position', '>', above.position)
      .execute()
    const { id } = await ctx.db
      .insertInto('quiz_sections')
      .values({ activity_id: quiz.id, heading: 'New section', position: above.position + 1, shuffle: false, created_at: now, updated_at: now })
      .returning('id')
      .executeTakeFirstOrThrow()
    await write(
      ctx,
      slots.map((slot, index) => (index >= from && slot.section_id === first.section_id ? { ...slot, section_id: id } : slot)),
    )
    return { id }
  })

export async function changeSection(ctx: Context, quiz: Quiz, id: number, values: { heading?: string | null; shuffle?: boolean }): Promise<void> {
  const { numUpdatedRows } = await ctx.db
    .updateTable('quiz_sections')
    .set({ ...values, updated_at: new Date() })
    .where('activity_id', '=', quiz.id)
    .where('id', '=', id)
    .executeTakeFirst()
  if (numUpdatedRows === 0n) missing()
}

/** Its questions join the section above. The first section always stays. */
export const removeSection = (ctx: Context, quiz: Quiz, id: number): Promise<void> =>
  changing(ctx, quiz, async (ctx, slots) => {
    const sections = await sectionsOf(ctx, quiz)
    const at = sections.findIndex((section) => section.id === id)
    found(sections[at])
    const above = sections[at - 1]
    if (!above) return fieldErrors({ heading: 'The first section cannot be removed.' })
    // Pages stay as they are, also when two of them had the same number.
    await write(
      ctx,
      slots.map((slot) => (slot.section_id === id ? { ...slot, section_id: above.id } : slot)),
    )
    await ctx.db.deleteFrom('quiz_sections').where('id', '=', id).execute()
  })
