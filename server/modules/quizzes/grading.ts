import { sql } from 'kysely'
import { round } from '../../../shared/grades.ts'
import { type GradingMethod, type MarkInput, markProblem, typedMark } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { fraction, points, stateOf } from '../questions/engine.ts'
import { type Answer, type Attempt, activityOf, answersOf, hold, quizOf, shareOf, sums } from './rows.ts'

/**
 * Marks a finished attempt from its frozen questions, sets its status and records the grade. Safe to run again: marks a
 * person gave are kept.
 */
export async function grade(ctx: Context, attemptId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const attempt = await hold(ctx, attemptId)
    const marked = (await answersOf(ctx, attemptId)).map((answer) => ({ answer, ...markOf(answer, attempt) }))
    await saveMarks(
      ctx,
      marked.filter(({ answer, points, state }) => points !== answer.points || state !== answer.state).map(({ answer, points, state }) => ({ ...answer, points, state })),
    )
    await ctx.db
      .updateTable('quiz_attempts')
      .set({ status: marked.some((one) => one.points === null) ? 'submitted' : 'graded', updated_at: new Date() })
      .where('id', '=', attemptId)
      .execute()
    await recordScore(ctx, await activityOf(ctx, attempt.activity_id), attempt.user_id)
  })
}

function markOf(answer: Answer, attempt: Pick<Attempt, 'behaviour'>) {
  const { question, answer_key: key, response, max_points: max } = answer
  // The state is about the answer itself: right after three tries is right, though it earns less.
  if (answer.marked_by === null) return { points: points(answer, attempt.behaviour), state: stateOf(question, fraction(question, key, response), response) }
  return { points: answer.points, state: stateOf(question, max > 0 ? (answer.points ?? 0) / max : 0, response) }
}

async function saveMarks(ctx: Context, answers: Pick<Answer, 'id' | 'points' | 'state'>[]): Promise<void> {
  if (answers.length === 0) return
  await sql`update quiz_answers set points = marks.points, state = marks.state, updated_at = ${new Date()}::timestamp
    from unnest(${answers.map((one) => one.id)}::bigint[], ${answers.map((one) => one.points)}::numeric[], ${answers.map((one) => one.state)}::text[]) as marks (id, points, state)
    where quiz_answers.id = marks.id`.execute(ctx.db)
}

type Finished = { status: string; earned: number | null; possible: number | null }

/** The result of a student as a share of the maximum, 0 to 1. Null when nothing counts yet. attempts: the finished ones, the oldest first. */
export function resultOf(attempts: Finished[], method: GradingMethod): number | null {
  const counted = attempts.filter((attempt) => attempt.possible)
  // The first attempt counts even while an essay in it waits, so a later one must not take its place.
  const shares = (method === 'first' ? counted.slice(0, 1) : counted).map(shareOf).filter((share) => share !== null)
  if (shares.length === 0) return null
  if (method === 'highest') return Math.max(...shares)
  if (method === 'average') return shares.reduce((sum, share) => sum + share, 0) / shares.length
  return (method === 'first' ? shares[0] : shares.at(-1)) as number
}

async function resultFor(ctx: Context, activityId: number, userId: number, method: GradingMethod): Promise<number | null> {
  const attempts = await ctx.db
    .selectFrom('quiz_attempts')
    .select(['status', sums().earned.as('earned'), sums().possible.as('possible')])
    .where('activity_id', '=', activityId)
    .where('user_id', '=', userId)
    .where('status', '<>', 'in_progress')
    .orderBy('number')
    .execute()
  return resultOf(attempts, method)
}

/** Sends the score of a student to the gradebook, from the attempts the grading method counts. clear: also when nothing counts any more. */
export async function recordScore(ctx: Context, activity: Activity, userId: number, { clear = false } = {}): Promise<void> {
  const { grading_method: method } = await quizOf(ctx, activity.id)
  if (!clear && (await resultFor(ctx, activity.id, userId, method)) === null) return
  const item = await gradebook.itemFor(ctx, activity)
  await inTransaction(ctx, async (ctx) => {
    // Read again under the lock, or two attempts marked at once would each miss the other.
    await gradebook.row(ctx, item.id, userId)
    const share = await resultFor(ctx, activity.id, userId, method)
    if (share !== null || clear) await gradebook.record(ctx, item, userId, share === null ? null : round(share * item.max_points, 2))
  })
}

/** Everybody's score again, after the grading method or the maximum changed. */
export const rescore: gradebook.Rescore = async (ctx, activity, userId) => {
  if (userId !== undefined) return recordScore(ctx, activity, userId)
  const people = await ctx.db
    .selectFrom('quiz_attempts')
    .select('user_id')
    .distinct()
    .where('activity_id', '=', activity.id)
    .where('status', '=', 'graded')
    .orderBy('user_id')
    .execute()
  for (const { user_id } of people) await recordScore(ctx, activity, user_id)
}

/** Whether an empty mark is refused: an essay has no automatic mark to go back to. */
export const needsMark = (answer: Pick<Answer, 'marked_by' | 'question'>): boolean => answer.marked_by !== null && answer.question.type === 'essay'

/** was: what the marker saw there. Null: replace whatever stands there, after they read that another person marked it too. */
export type TypedMark = MarkInput & { id: number; was: MarkInput | null }

/** The mark and the comment of an answer as somebody types them. */
export const stored = (answer: Pick<Answer, 'points' | 'feedback'>): MarkInput => ({ points: typedMark(answer.points), comment: answer.feedback ?? '' })

/** What is wrong with a typed mark, or null. Ask it while the attempt is held. */
export function wrongWith(answer: Answer, { points, was }: TypedMark): string | null {
  const now = stored(answer)
  if (was && (now.points !== was.points || now.comment !== was.comment))
    return `Someone else marked this after you opened the page: ${now.points || 'no mark'}. Save again to use yours instead.`
  return markProblem(points, answer.max_points, needsMark(answer))
}

/**
 * The marks and comments of a person for answers of one finished attempt. An empty mark goes back to the automatic one.
 * Ask quizAttempt.mark first. field: where the form shows what is wrong with which answer.
 */
export async function markAnswers(
  ctx: PersonContext,
  attempt: Pick<Attempt, 'id'>,
  marks: TypedMark[],
  field: (id: number) => string = () => 'points',
): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const { status, activity_id } = await hold(ctx, attempt.id)
    if (status !== 'submitted' && status !== 'graded') missing()
    const answers = new Map((await answersOf(ctx, attempt.id)).map((answer) => [answer.id, answer]))
    const { course_id } = await activityOf(ctx, activity_id)

    for (const mark of marks) {
      const { id, points: typed, comment } = mark
      const answer = found(answers.get(id))
      const wrong = wrongWith(answer, mark)
      if (wrong) fieldErrors({ [field(id)]: wrong })

      const given = typed.trim() === '' ? null : Number(typed)
      // Only a changed mark becomes a person's mark.
      const change = given === null ? { points: null, marked_by: null } : typedMark(given) !== typedMark(answer.points) ? { points: given, marked_by: ctx.user.id } : {}
      const next = { feedback: comment.trim() || null, ...change }
      if (next.feedback === answer.feedback && (next.points === undefined || (next.points === answer.points && next.marked_by === answer.marked_by))) continue
      await ctx.db
        .updateTable('quiz_answers')
        .set({ ...next, updated_at: new Date() })
        .where('id', '=', id)
        .execute()
      await audit(ctx, 'answer.marked', { subject: ['quiz_attempt', attempt.id], courseId: course_id, data: { question: answer.position, points: next.points ?? answer.points } })
    }
    await grade(ctx, attempt.id)
  })
}
