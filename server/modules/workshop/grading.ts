import { sql } from 'kysely'
import { round } from '../../../shared/grades.ts'
import type { Answer } from '../../../shared/workshop.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { hold, type Item, itemFor, record, updateItem } from '../../core/gradebook.ts'
import { oneOf } from '../../core/standing.ts'
import { type Assessment, assessmentsIn, type Criterion, criteriaOf, type Place, type Score, type Submission, secondItem, studentsOf, type Workshop } from './workshop.ts'

/**
 * Turns assessments into two grades for each person: one for their work, one for how well they assessed.
 * Everything is kept as a percentage until it goes to the gradebook.
 */

type Rules = Pick<Workshop, 'strategy' | 'error_grades'> & { criteria: Criterion[] }

/** How many percent each percent of difference from the best assessment costs, by strictness. */
const cost: Record<number, number> = { 1: 0.5, 2: 0.75, 3: 1, 4: 1.5, 5: 2 }

const sum = (numbers: number[]) => numbers.reduce((total, one) => total + one, 0)

// ---- The assessment form

/** Once someone has used the assessment form it can no longer change. */
export async function formInUse(ctx: Context, activityId: number): Promise<boolean> {
  const used = await ctx.db
    .selectFrom('workshop_scores')
    .innerJoin('workshop_criteria', 'workshop_criteria.id', 'workshop_scores.workshop_criterion_id')
    .select('workshop_scores.id')
    .where('workshop_criteria.activity_id', '=', activityId)
    .limit(1)
    .executeTakeFirst()
  return used !== undefined
}

/** Is there an assessment form with what the grading strategy needs? The strategy can change after the form was written. */
export function formReady({ strategy, error_grades }: Pick<Workshop, 'strategy' | 'error_grades'>, criteria: Criterion[]): boolean {
  if (criteria.length === 0) return false
  if (strategy === 'errors') return Object.keys(error_grades ?? {}).length > 0
  return strategy !== 'rubric' || criteria.every(({ levels }) => new Set(levels.map((level) => level.points)).size > 1)
}

// ---- The sums

/** How well each criterion was met, 0 to 1. */
function shares({ strategy, criteria }: Rules, scores: Pick<Score, 'workshop_criterion_id' | 'points'>[]): number[] {
  const given = new Map(scores.map((score) => [score.workshop_criterion_id, score.points ?? 0]))
  return criteria.map(({ id, max_points, levels }) => {
    const points = given.get(id) ?? 0
    if (strategy === 'accumulative') return points / max_points
    if (strategy === 'errors') return points > 0 ? 1 : 0
    if (strategy === 'comments') return 1
    const [lowest, highest] = [levels[0]?.points ?? 0, levels.at(-1)?.points ?? 0]
    return highest > lowest ? (points - lowest) / (highest - lowest) : 1
  })
}

/** How much each criterion counts. */
const weights = ({ strategy, criteria }: Rules): number[] =>
  criteria.map(({ weight, levels }) => {
    if (strategy === 'rubric') return (levels.at(-1)?.points ?? 0) - (levels[0]?.points ?? 0)
    return strategy === 'comments' ? 1 : weight
  })

/** The grade that one assessment gives, 0 to 100. */
export function percentOf(rules: Rules, scores: Pick<Score, 'workshop_criterion_id' | 'points'>[]): number {
  const [met, counts] = [shares(rules, scores), weights(rules)]

  if (rules.strategy === 'errors') {
    const mistakes = sum(counts.filter((_, index) => met[index] === 0))
    // A number that is not in the table gets the grade of the nearest lower one.
    const line = Object.entries(rules.error_grades ?? {})
      .map(([count, grade]) => ({ count: Number(count), grade: Number(grade) }))
      .filter(({ count }) => count <= mistakes)
      .sort((a, b) => b.count - a.count)[0]
    return line?.grade ?? 100
  }

  const total = sum(counts)
  return total > 0 ? round((100 * sum(counts.map((count, index) => count * (met[index] ?? 0)))) / total, 2) : 100
}

/** The average difference between two assessments, 0 to 100. */
const distance = (one: number[], other: number[], counts: number[]): number =>
  (100 * sum(counts.map((count, index) => count * Math.abs((one[index] ?? 0) - (other[index] ?? 0))))) / (sum(counts) || 1)

export type Judged = Pick<Assessment, 'id' | 'weight' | 'percent' | 'assessed_at'> & { scores: Pick<Score, 'workshop_criterion_id' | 'points'>[] }

/** The weighted average of the assessments of one submission, and how near each one is to the best of them. */
export function settle(rules: Rules, strictness: number, assessments: Judged[]): { percent: number | null; quality: Map<number, number | null> } {
  const counts = weights(rules)
  const done = assessments.filter((one) => one.assessed_at !== null).map((one) => ({ ...one, met: shares(rules, one.scores) }))
  const counting = done.filter((one) => one.weight > 0)
  const total = sum(counting.map((one) => one.weight))
  const judges = total === 0 ? done : counting

  // The best assessment is the one nearest to the average of all of them. Two can be equally near.
  const heavy = (one: Judged) => Math.max(1, one.weight)
  const all = Math.max(1, sum(judges.map(heavy)))
  const average = counts.map((_, index) => sum(judges.map((one) => heavy(one) * (one.met[index] ?? 0))) / all)
  const gaps = judges.map((one) => round(distance(one.met, average, counts), 4))
  const nearest = Math.min(...gaps)
  const best = judges.filter((_, index) => gaps[index] === nearest)

  return {
    percent: total === 0 ? null : round(sum(counting.map((one) => one.weight * (one.percent ?? 0))) / total, 2),
    quality: new Map([
      ...assessments.map((one): [number, null] => [one.id, null]),
      ...done.map((one): [number, number] => {
        const far = Math.min(...best.map((other) => distance(one.met, other.met, counts)))
        return [one.id, round(Math.max(0, 100 - (cost[strictness] ?? 1) * far), 2)]
      }),
    ]),
  }
}

/** A percentage as marks on this item, or null when there is none. */
export const pointsOf = (percent: number | null | undefined, item: Pick<Item, 'max_points'> | null): number | null =>
  percent == null || item === null ? null : round((percent / 100) * item.max_points, 2)

/** shortcut: percent keeps two decimals, so a maximum far above 100 can lose a few hundredths of a mark; widen the column if that matters. */
export const percentFrom = (points: number | null, item: Pick<Item, 'max_points'> | null): number | null =>
  points === null || item === null ? null : round((100 * points) / item.max_points, 2)

/** A person's decision beats the calculation. */
export const finalPercent = (work: Pick<Submission, 'percent' | 'override_percent'> | null | undefined): number | null => work?.override_percent ?? work?.percent ?? null
/** How good the assessing was, 0 to 100. */
export const finalQuality = (one: Pick<Assessment, 'quality_percent' | 'quality_override'>): number | null => one.quality_override ?? one.quality_percent

// ---- Assessing

/** The staff assessment of an example, which everyone compares with. There is one, with weight 1. */
export const referenceOf = (ctx: Context, exampleId: number): Promise<Assessment | undefined> =>
  ctx.db.selectFrom('workshop_assessments').selectAll().where('workshop_submission_id', '=', exampleId).where('weight', '>', 0).orderBy('id').limit(1).executeTakeFirst()

/** Saves one person's assessment. What people try on an example for practice has weight 0. Answers are kept by criterion id. */
export async function assess(
  ctx: PersonContext,
  { workshop }: Place,
  submission: Pick<Submission, 'id' | 'example_number'>,
  { answers, feedback }: { answers: Record<string, Answer>; feedback: string | null },
  asReference: boolean,
): Promise<void> {
  const criteria = await criteriaOf(ctx, workshop.activity_id)
  // Two teachers at once would each make a reference.
  await ctx.db.selectFrom('workshop_submissions').select('id').where('id', '=', submission.id).forUpdate().execute()

  const scores = criteria.map(({ id, levels }) => {
    const { points = null, level = null, comment = null } = answers[id] ?? {}
    return { workshop_criterion_id: id, workshop_level_id: level, points: level === null ? points : (levels.find((one) => one.id === level)?.points ?? null), comment }
  })
  const values = { feedback, assessed_at: new Date(), percent: percentOf({ ...workshop, criteria }, scores), updated_at: new Date() }
  const known = asReference ? await referenceOf(ctx, submission.id) : undefined
  const own = { workshop_submission_id: submission.id, user_id: known?.user_id ?? ctx.user.id, weight: submission.example_number > 0 && !asReference ? 0 : 1 }

  const { id } = await ctx.db
    .insertInto('workshop_assessments')
    .values({ ...own, ...values })
    .onConflict((row) => row.columns(['workshop_submission_id', 'user_id']).doUpdateSet(asReference ? { ...values, weight: 1 } : values))
    .returning('id')
    .executeTakeFirstOrThrow()
  await ctx.db
    .insertInto('workshop_scores')
    .values(scores.map((score) => ({ ...score, workshop_assessment_id: id })))
    .onConflict((row) =>
      row.columns(['workshop_assessment_id', 'workshop_criterion_id']).doUpdateSet((eb) => ({
        workshop_level_id: eb.ref('excluded.workshop_level_id'),
        points: eb.ref('excluded.points'),
        comment: eb.ref('excluded.comment'),
        updated_at: new Date(),
      })),
    )
    .execute()
}

// ---- Both grades of everybody

/** Works out both grades for everyone, from all assessments made so far. Grades set by a person stay. */
export async function calculate(ctx: Context, workshop: Workshop): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const { activity_id: id, strictness } = workshop
    const rules = { ...workshop, criteria: await criteriaOf(ctx, id) }
    const work = await ctx.db.selectFrom('workshop_submissions').select('id').where('activity_id', '=', id).where('example_number', '=', 0).execute()
    const columns = [
      'workshop_assessments.id',
      'workshop_assessments.workshop_submission_id',
      'workshop_assessments.weight',
      'workshop_assessments.percent',
      'workshop_assessments.assessed_at',
    ] as const
    const assessments = await assessmentsIn(ctx, id).select(columns).execute()
    const scores = await assessmentsIn(ctx, id)
      .innerJoin('workshop_scores', 'workshop_scores.workshop_assessment_id', 'workshop_assessments.id')
      .select(['workshop_scores.workshop_assessment_id', 'workshop_scores.workshop_criterion_id', 'workshop_scores.points'])
      .execute()
    const scoresOf = Map.groupBy(scores, (score) => score.workshop_assessment_id)
    const given = Map.groupBy(
      assessments.map((one) => ({ ...one, scores: scoresOf.get(one.id) ?? [] })),
      (one) => one.workshop_submission_id,
    )

    const settled = work.map((one) => ({ id: one.id, ...settle(rules, strictness, given.get(one.id) ?? []) }))
    const quality = settled.flatMap((one) => [...one.quality])
    await sql`update workshop_submissions as old set percent = new.percent, updated_at = ${new Date()}
      from unnest(${settled.map((one) => one.id)}::bigint[], ${settled.map((one) => one.percent)}::numeric[]) as new (id, percent)
      where old.id = new.id and old.percent is distinct from new.percent`.execute(ctx.db)
    await sql`update workshop_assessments as old set quality_percent = new.percent, updated_at = ${new Date()}
      from unnest(${quality.map(([one]) => one)}::bigint[], ${quality.map(([, percent]) => percent)}::numeric[]) as new (id, percent)
      where old.id = new.id and old.quality_percent is distinct from new.percent`.execute(ctx.db)
  })
}

/**
 * The grade for assessing in percent, by person: the average over everything they were asked to assess.
 * What they did not do counts as 0.
 */
export async function assessingPercents(ctx: Context, activityId: number, userIds?: number[]): Promise<Map<number, number>> {
  let query = assessmentsIn(ctx, activityId)
    .select('workshop_assessments.user_id')
    .select(sql<number>`round(avg(coalesce(workshop_assessments.quality_override, workshop_assessments.quality_percent, 0)), 2)`.as('percent'))
    .groupBy('workshop_assessments.user_id')
  if (userIds) query = query.where('workshop_assessments.user_id', '=', oneOf(userIds))
  return new Map((await query.execute()).map((row) => [row.user_id, row.percent]))
}

/** Sends both grades to the gradebook. It does not show them: staff may have hidden them there. */
export async function send(ctx: Context, place: Place): Promise<void> {
  const { activity, workshop } = place
  await inTransaction(ctx, async (ctx) => {
    const item = await itemFor(ctx, activity)
    const second = await secondItem(ctx, place)
    const ids = second ? [item.id, second.id] : [item.id]
    await hold(ctx, ids)
    await calculate(ctx, workshop)

    const work = await ctx.db
      .selectFrom('workshop_submissions')
      .select(['user_id', 'percent', 'override_percent', 'feedback'])
      .where('activity_id', '=', activity.id)
      .where('example_number', '=', 0)
      .execute()
    const workOf = new Map(work.map((one) => [one.user_id, one]))
    const assessing = await assessingPercents(ctx, activity.id)
    const saved = await ctx.db.selectFrom('grades').selectAll().where('grade_item_id', '=', oneOf(ids)).execute()
    const savedOf = new Map(saved.map((grade) => [`${grade.grade_item_id} ${grade.user_id}`, grade]))

    // No row for someone who did nothing, but a mark sent before is taken back. A mark that is already there needs no query.
    const give = async (column: Item, userId: number, percent: number | null, feedback: string | null) => {
      const points = pointsOf(percent, column)
      const grade = savedOf.get(`${column.id} ${userId}`)
      const there = points === null ? (grade?.points ?? null) === null : grade?.points === points && grade.activity_points === points
      if (there && (feedback === null || points === null || (grade?.feedback ?? '') === feedback.trim())) return
      await record(ctx, column, userId, points, { feedback })
    }
    for (const { id } of await studentsOf(ctx, activity.course_id).select('users.id').orderBy('users.id').execute()) {
      const own = workOf.get(id)
      await give(item, id, finalPercent(own), own?.feedback ?? '')
      if (second) await give(second, id, assessing.get(id) ?? null, null)
    }
  })
}

/** Hides or shows both grades. Each person is told once, when the grades appear. */
export async function show(ctx: Context, place: Place, visible: boolean): Promise<void> {
  const second = await secondItem(ctx, place)
  await updateItem(ctx, await itemFor(ctx, place.activity), { is_visible: visible })
  if (second) await updateItem(ctx, second, { is_visible: visible })
}

/** The mark that this student may see now, straight from the gradebook, so what staff changed or hid there is the same here. */
export async function shownGrade(ctx: Context, item: Item, userId: number) {
  const grade = await ctx.db.selectFrom('grades').select(['points', 'feedback', 'is_hidden']).where('grade_item_id', '=', item.id).where('user_id', '=', userId).executeTakeFirst()
  return { shown: item.is_visible && !grade?.is_hidden, points: grade?.points ?? null, feedback: grade?.feedback ?? null }
}

// ---- What staff correct

export async function override(ctx: PersonContext, { course }: Place, submission: Submission, percent: number | null, feedback: string | null, publish: boolean): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .updateTable('workshop_submissions')
      .set({ override_percent: percent, overridden_by: percent === null ? null : ctx.user.id, feedback, is_published: publish, updated_at: new Date() })
      .where('id', '=', submission.id)
      .execute()
    await audit(ctx, 'grade.changed', { subject: ['workshop_submission', submission.id], courseId: course.id, data: { student_id: submission.user_id, percent } })
  })
}

export async function overrideAssessing(
  ctx: PersonContext,
  { course, workshop }: Place,
  one: Assessment,
  weight: number,
  percent: number | null,
  feedback: string | null,
): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .updateTable('workshop_assessments')
      .set({ weight, quality_override: percent, overridden_by: percent === null ? null : ctx.user.id, reviewer_feedback: feedback, updated_at: new Date() })
      .where('id', '=', one.id)
      .execute()
    await audit(ctx, 'grade.changed', {
      subject: ['workshop_submission', one.workshop_submission_id],
      courseId: course.id,
      data: { student_id: one.user_id, weight, assessing_percent: percent },
    })
    // The weight changes the average.
    await calculate(ctx, workshop)
  })
}
