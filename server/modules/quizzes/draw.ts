import { sql } from 'kysely'
import type { Question } from '../../../shared/questions.ts'
import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { type Key, shuffled, snapshot, type Version } from '../questions/engine.ts'

/** Turns the slots of a quiz into the questions of one attempt. */

type Slots = Awaited<ReturnType<typeof slotsOf>>
type Slot = Slots[number]
type Picked = Version & { question_id: number }

/** A question of an attempt before anybody answered it. */
export type Drawn = {
  question_id: number
  slot: number
  position: number
  page: number
  heading: string | null
  max_points: number
  question: Question
  answer_key: Key
}

/** The slots of a quiz in order, each with the version of its question a new attempt gets. */
export const slotsOf = (ctx: Context, activityId: number) =>
  ctx.db
    .selectFrom('quiz_slots')
    .leftJoin('question_versions as v', (join) =>
      join
        .onRef('v.question_id', '=', 'quiz_slots.question_id')
        .on('v.number', '=', sql<number>`coalesce(quiz_slots.version, (select max(number) from question_versions where question_id = quiz_slots.question_id))`),
    )
    .select([
      'quiz_slots.id',
      'quiz_slots.section_id',
      'quiz_slots.position',
      'quiz_slots.page',
      'quiz_slots.mark',
      'quiz_slots.question_id',
      'quiz_slots.random_category_id',
      'quiz_slots.random_subcategories',
      'quiz_slots.random_tags',
      'v.type',
      'v.name',
      'v.text',
      'v.content',
      'v.answer_key',
      'v.general_feedback',
    ])
    .where('quiz_slots.activity_id', '=', activityId)
    .orderBy('quiz_slots.position')
    .orderBy('quiz_slots.id')
    .execute()

const isRandom = (slot: Slot) => slot.question_id === null

/**
 * Freezes the questions for one attempt: draws the random ones, shuffles inside sections. A student gets random questions
 * they have not had before while there are any.
 */
export async function draw(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>, shuffleWithin: boolean, userId: number | null): Promise<Drawn[]> {
  const [slots, sections] = await Promise.all([
    slotsOf(ctx, activity.id),
    ctx.db.selectFrom('quiz_sections').select(['id', 'heading', 'shuffle']).where('activity_id', '=', activity.id).orderBy('position').orderBy('id').execute(),
  ])
  const versions = await pick(ctx, activity, slots, userId)
  const drawn: Drawn[] = []

  for (const section of sections) {
    const mine = slots.filter((slot) => slot.section_id === section.id && versions.has(slot.id))
    // Shuffling changes which question sits where, not how many are on each page.
    const pages = mine.map((slot) => slot.page)
    for (const [index, slot] of (section.shuffle ? shuffled(mine) : mine).entries()) {
      const version = versions.get(slot.id) as Picked
      drawn.push({
        question_id: version.question_id,
        slot: slot.position,
        position: drawn.length + 1,
        page: pages[index] as number,
        heading: index === 0 ? section.heading : null,
        max_points: version.type === 'description' ? 0 : slot.mark,
        ...snapshot(version, shuffleWithin),
      })
    }
  }
  return drawn
}

/** Why an attempt cannot start, in words for staff. Null when it can. */
export async function problem(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>): Promise<string | null> {
  const slots = await slotsOf(ctx, activity.id)
  if (slots.length === 0) return 'This quiz has no questions yet.'
  const { size } = await pick(ctx, activity, slots, null)
  return size < slots.length ? 'This quiz asks for more random questions than its question bank category has.' : null
}

/** The question of each slot. A random slot with nothing left to draw is missing. */
async function pick(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>, slots: Slots, userId: number | null): Promise<Map<number, Picked>> {
  const picked = new Map<number, Picked>()
  // Its version can be gone after a restore.
  for (const slot of slots) if (slot.question_id !== null && slot.type !== null) picked.set(slot.id, slot as Picked)

  const random = slots.filter(isRandom)
  if (random.length === 0) return picked

  const used = new Set([...picked.values()].map((version) => version.question_id))
  const seen = new Set(userId === null ? [] : await questionsSeen(ctx, activity.id, userId))
  const pools = new Map<string, number[]>()
  const drawn = new Map<number, number>()

  for (const slot of random) {
    const tags = (slot.random_tags as string[] | null) ?? []
    const pool = JSON.stringify([slot.random_category_id, slot.random_subcategories, tags])
    if (!pools.has(pool)) {
      const ids = shuffled(await drawable(ctx, activity.course_id, slot.random_category_id, slot.random_subcategories, tags))
      pools.set(pool, [...ids.filter((id) => !seen.has(id)), ...ids.filter((id) => seen.has(id))])
    }
    const id = pools.get(pool)?.find((one) => !used.has(one))
    if (id === undefined) continue
    used.add(id)
    drawn.set(slot.id, id)
  }

  const versions = await latestVersions(ctx, [...drawn.values()])
  for (const [slotId, questionId] of drawn) {
    const version = versions.get(questionId)
    if (version) picked.set(slotId, version)
  }
  return picked
}

const questionsSeen = async (ctx: Context, activityId: number, userId: number): Promise<number[]> =>
  (
    await ctx.db
      .selectFrom('quiz_answers')
      .innerJoin('quiz_attempts', 'quiz_attempts.id', 'quiz_answers.quiz_attempt_id')
      .select('quiz_answers.question_id')
      .distinct()
      .where('quiz_attempts.activity_id', '=', activityId)
      .where('quiz_attempts.user_id', '=', userId)
      .execute()
  ).map((row) => row.question_id)

/** Ready questions a random slot may draw. A description is no question, so it is never drawn. A question needs all of the tags. */
export async function drawable(ctx: Context, courseId: number, categoryId: number | null, subcategories: boolean, tags: string[]): Promise<number[]> {
  if (categoryId === null) return []
  const { rows } = await sql<{ id: number }>`
    with recursive inside as (
      select id from question_categories where id = ${categoryId} and course_id = ${courseId}
      union select child.id from question_categories child join inside on child.parent_id = inside.id where ${subcategories}
    )
    select q.id from questions q
    where q.category_id in (select id from inside) and q.status = 'ready' and q.type <> 'description' and q.deleted_at is null
      and (select count(distinct tag) from question_tags where question_id = q.id and tag = any(${tags}::text[])) = ${new Set(tags).size}
    order by q.id`.execute(ctx.db)
  return rows.map((row) => row.id)
}

export async function latestVersions(ctx: Context, questionIds: number[]): Promise<Map<number, Picked>> {
  const rows = await ctx.db
    .selectFrom('question_versions')
    .select(['question_id', 'type', 'text', 'content', 'answer_key', 'general_feedback'])
    .distinctOn('question_id')
    .where('question_id', '=', oneOf(questionIds))
    .orderBy('question_id')
    .orderBy('number', 'desc')
    .execute()
  return new Map(rows.map((row) => [row.question_id, row]))
}
