import type { FastifyReply } from 'fastify'
import { round } from '../../../shared/grades.ts'
import type { StatisticsSet } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { type Cell, sendTable, startDownload } from '../../core/download.ts'
import { fraction, snapshot, type Version } from '../questions/engine.ts'
import { slotsOf } from './draw.ts'
import { chosenGroup, numbered, reachable, typeLabel } from './reports.ts'
import { shareOf, sums } from './rows.ts'

// ---- Classical test statistics, from plain numbers. Every result is null when there is too little to work it out.

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)
export const mean = (values: number[]): number | null => (values.length === 0 ? null : sum(values) / values.length)

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
}

/** Sample covariance. Both lists are in the same order of attempts. */
export function covariance(x: number[], y: number[]): number | null {
  if (x.length < 2) return null
  const [meanX, meanY] = [sum(x) / x.length, sum(y) / y.length]
  return sum(x.map((value, index) => (value - meanX) * ((y[index] as number) - meanY))) / (x.length - 1)
}

export function deviation(values: number[]): number | null {
  const variance = covariance(values, values)
  return variance === null ? null : Math.sqrt(variance)
}

function moment(values: number[], power: number): number {
  const middle = sum(values) / values.length
  return sum(values.map((value) => (value - middle) ** power)) / values.length
}

export function skewness(values: number[]): number | null {
  const n = values.length
  const variance = covariance(values, values)
  return n < 3 || !variance ? null : ((n ** 2 / ((n - 1) * (n - 2))) * moment(values, 3)) / variance ** 1.5
}

export function kurtosis(values: number[]): number | null {
  const n = values.length
  const variance = covariance(values, values)
  if (n < 4 || !variance) return null
  return (n ** 2 * ((n + 1) * moment(values, 4) - 3 * (n - 1) * moment(values, 2) ** 2)) / ((n - 1) * (n - 2) * (n - 3)) / variance ** 2
}

/** Cronbach's alpha as a percentage, with the two figures that follow from it. scores: per question, each in the same order of attempts. */
export function reliability(scores: number[][], totals: number[]) {
  const variance = covariance(totals, totals)
  if (scores.length < 2 || !variance) return { consistency: null, error_ratio: null, standard_error: null }
  const parts = sum(scores.map((own) => covariance(own, own) ?? 0))
  const alpha = (scores.length / (scores.length - 1)) * (1 - parts / variance)
  // Alpha is at most 1, but rounding can overshoot.
  const ratio = Math.sqrt(Math.max(0, 1 - alpha))
  return { consistency: 100 * alpha, error_ratio: 100 * ratio, standard_error: ratio * Math.sqrt(variance) }
}

const totalsOf = (scores: number[][]): number[] => (scores[0] ?? []).map((_, attempt) => sum(scores.map((own) => own[attempt] as number)))
const upward = (values: number[]): number[] => values.toSorted((a, b) => a - b)

/** How well each question works, as percentages. most: what each question can give. */
export function questionFigures(scores: number[][], most: number[]) {
  const totals = totalsOf(scores)
  const roots = scores.map((own) => {
    const share = covariance(own, totals)
    return share === null || share < 0 ? null : Math.sqrt(share)
  })
  const allRoots = sum(roots.map((value) => value ?? 0))
  const allMost = sum(most)

  return scores.map((own, index) => {
    const max = most[index] as number
    const rest = totals.map((total, attempt) => total - (own[attempt] as number))
    const together = covariance(own, rest) ?? 0
    const spread = (deviation(own) ?? 0) * (deviation(rest) ?? 0)
    const best = covariance(upward(own), upward(rest)) ?? 0
    const average = mean(own)
    const differs = deviation(own)
    const weight = roots[index] ?? null
    return {
      facility: max > 0 && average !== null ? (100 * average) / max : null,
      deviation: max > 0 && differs !== null ? (100 * differs) / max : null,
      intended: allMost > 0 ? (100 * max) / allMost : null,
      effective: allRoots > 0 && weight !== null ? (100 * weight) / allRoots : null,
      discrimination: spread > 0 ? (100 * together) / spread : null,
      efficiency: best > 0 ? (100 * together) / best : null,
    }
  })
}

const unknown = { facility: null, deviation: null, intended: null, effective: null, discrimination: null, efficiency: null }

// ---- Results > Statistics

/**
 * How the quiz and each of its questions worked. from: which attempts of each student count.
 * shortcut: works everything out on each visit; keep the result for a few minutes when a quiz has tens of thousands of attempts.
 */
export async function statistics(ctx: Context, activity: Activity, group: number | null, from: StatisticsSet) {
  const graded = ctx.db
    .selectFrom('quiz_attempts')
    .where(await reachable(ctx, activity, await chosenGroup(ctx, activity, group)))
    .where('status', '=', 'graded')
  const [rows, answers, questions, guesses] = await Promise.all([
    graded
      .select(['id', 'user_id', sums().earned.as('earned'), sums().possible.as('possible')])
      .orderBy('number')
      .orderBy('id')
      .execute(),
    ctx.db.selectFrom('quiz_answers').select(['quiz_attempt_id', 'slot', 'points']).where('quiz_attempt_id', 'in', graded.select('id')).execute(),
    numbered(ctx, activity.id),
    guessesOf(ctx, activity.id),
  ])
  const attempts = rows.flatMap(({ id, user_id, earned, possible }) => {
    const share = shareOf({ status: 'graded', earned, possible })
    return share === null ? [] : [{ id, user_id, share: 100 * share }]
  })
  type One = (typeof attempts)[number]
  const byStudent = [...Map.groupBy(attempts, (attempt) => attempt.user_id).values()]
  const sets: Record<StatisticsSet, One[]> = {
    highest: byStudent.map((own) => own.reduce((best, one) => (one.share > best.share ? one : best))),
    all: attempts,
    first: byStudent.map((own) => own[0] as One),
    last: byStudent.map((own) => own.at(-1) as One),
  }
  const used = sets[from]
  const shares = used.map((attempt) => attempt.share)
  const averageOf = (set: StatisticsSet) => mean(sets[set].map((attempt) => attempt.share))

  const earned = new Map(answers.map((answer) => [`${answer.quiz_attempt_id} ${answer.slot}`, answer.points ?? 0]))
  // A question that was not in an attempt earned nothing there.
  const scores = questions.map(({ slot }) => used.map((attempt) => earned.get(`${attempt.id} ${slot}`) ?? 0))
  const most = questions.map((question) => question.max)
  const figures = used.length === 0 ? [] : questionFigures(scores, most)
  const { standard_error, ...reliable } = reliability(scores, totalsOf(scores))

  return {
    used: used.length,
    counts: { first: byStudent.length, all: attempts.length },
    averages: { first: averageOf('first'), all: averageOf('all'), last: averageOf('last'), highest: averageOf('highest') },
    spread: {
      median: median(shares),
      deviation: deviation(shares),
      skewness: skewness(shares),
      kurtosis: kurtosis(shares),
      ...reliable,
      standard_error: standard_error === null ? null : (standard_error * 100) / sum(most),
    },
    rows: questions.map(({ slot, number, name, type }, index) => ({
      number,
      type: typeLabel(type),
      name,
      attempts: used.filter((attempt) => earned.has(`${attempt.id} ${slot}`)).length,
      guess: guesses.get(slot) ?? null,
      ...(figures[index] ?? unknown),
    })),
  }
}

/** What picking an answer blindly earns, in percent, for the types where that can be worked out. By place in the quiz. */
async function guessesOf(ctx: Context, activityId: number): Promise<Map<number, number>> {
  const guesses = new Map<number, number>()
  for (const slot of await slotsOf(ctx, activityId)) {
    if (slot.question_id === null || slot.type === null || !['single_choice', 'true_false', 'matching'].includes(slot.type)) continue
    const { question, answer_key } = snapshot(slot as Version)
    const options = question.options ?? []
    const guess = slot.type === 'matching' ? 1 / Math.max(1, options.length) : mean(options.map((option) => fraction(question, answer_key, { selected: [option.id] }) ?? 0))
    if (guess !== null) guesses.set(slot.position, 100 * guess)
  }
  return guesses
}

const columns = {
  number: 'Question',
  type: 'Type',
  name: 'Question name',
  attempts: 'Attempts',
  facility: 'Facility index %',
  deviation: 'Standard deviation %',
  guess: 'Random guess score %',
  intended: 'Intended weight %',
  effective: 'Effective weight %',
  discrimination: 'Discrimination index %',
  efficiency: 'Discriminative efficiency %',
} as const

export async function download(ctx: PersonContext, reply: FastifyReply, activity: Activity, format: string, group: number | null, from: StatisticsSet) {
  await startDownload(ctx, 'quiz_statistics.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })
  const { rows } = await statistics(ctx, activity, group, from)
  const keys = Object.keys(columns) as (keyof typeof columns)[]
  const cell = (value: Cell): Cell => (typeof value === 'number' ? round(value, 2) : value)
  return sendTable(
    reply,
    format,
    `${activity.title} Statistics`,
    Object.values(columns),
    rows.map((row) => keys.map((key) => cell(row[key]))),
  )
}
