import { type SqlBool, sql } from 'kysely'
import { everythingShown, type ManualChoice, type MarkInput, markProblem, typedMark } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { review } from '../questions/engine.ts'
import { markAnswers, needsMark } from './grading.ts'
import { chosenGroup, numbered, reachable } from './reports.ts'
import type { Answer } from './rows.ts'

/** Results > Manual grading: one question at a time, for everyone who answered it. */

/** Answers of finished attempts that this person may mark, as quizAttempt.mark says for one. Never their own. */
const answers = async (ctx: PersonContext, activity: Activity, group: number | null) =>
  ctx.db
    .selectFrom('quiz_answers')
    .innerJoin('quiz_attempts', 'quiz_attempts.id', 'quiz_answers.quiz_attempt_id')
    .where(await reachable(ctx, activity, group))
    .where('quiz_attempts.status', 'in', ['submitted', 'graded'])
    .where('quiz_attempts.user_id', '!=', ctx.user.id)

/** The questions a person has to mark or has marked, with how many. */
export async function overview(ctx: PersonContext, activity: Activity, group: number | null) {
  const counts = await (await answers(ctx, activity, await chosenGroup(ctx, activity, group)))
    .select([
      'quiz_answers.slot',
      sql<number>`count(*)`.as('total'),
      sql<number>`count(*) filter (where quiz_answers.points is null)`.as('waiting'),
      sql<number>`count(*) filter (where quiz_answers.marked_by is not null)`.as('marked'),
    ])
    .groupBy('quiz_answers.slot')
    .execute()
  const bySlot = new Map(counts.map((row) => [row.slot, row]))
  return (await numbered(ctx, activity.id)).flatMap(({ slot, number, name, type }) => {
    const { waiting = 0, marked = 0, total = 0 } = bySlot.get(slot) ?? {}
    return waiting + marked > 0 || type === 'essay' ? [{ slot, number, name, waiting, marked, total }] : []
  })
}

const stored = (answer: Pick<Answer, 'points' | 'feedback'>): MarkInput => ({ points: typedMark(answer.points), comment: answer.feedback ?? '' })

/** One page of answers to the question at this place in the quiz. */
export async function question(ctx: PersonContext, activity: Activity, group: number | null, slot: number, which: ManualChoice, size: number, page: number) {
  const { number, name } = found((await numbered(ctx, activity.id)).find((one) => one.slot === slot))
  const wanted = { waiting: sql<SqlBool>`quiz_answers.points is null`, marked: sql<SqlBool>`quiz_answers.marked_by is not null`, all: sql<SqlBool>`true` }[which]
  const query = (await answers(ctx, activity, await chosenGroup(ctx, activity, group))).where('quiz_answers.slot', '=', slot).where(wanted)
  const { total } = await query.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const at = Math.min(page, Math.max(1, Math.ceil(total / size)))
  const rows = await query
    .innerJoin('users', 'users.id', 'quiz_attempts.user_id')
    .leftJoin('users as marker', 'marker.id', 'quiz_answers.marked_by')
    .selectAll('quiz_answers')
    .select(['quiz_attempts.number', 'users.name', 'marker.name as marker'])
    .orderBy('quiz_answers.quiz_attempt_id')
    .limit(size)
    .offset((at - 1) * size)
    .execute()

  return {
    number,
    name,
    total,
    page: at,
    answers: (rows as unknown as (Answer & { number: number; name: string; marker: string | null })[]).map((answer) => ({
      id: answer.id,
      attempt: answer.number,
      name: answer.name,
      marker: answer.marker,
      max_points: answer.max_points,
      review: review(answer.question, answer.answer_key, answer.response, everythingShown),
      mark: stored(answer),
    })),
  }
}

/** was: what stood there when the page was opened. Null: replace whatever stands there, after somebody read that another person marked it too. */
export type TypedMark = MarkInput & { id: number; was: MarkInput | null }

/** Saves the changed marks of a page and says how many. Nothing is saved when one of them is wrong, or when somebody else marked meanwhile. */
export async function save(ctx: PersonContext, activity: Activity, typed: TypedMark[]): Promise<number> {
  // "2.50" and "2.5" are the same mark.
  const shortest = (text: string) => (/^\d+(\.\d+)?$/.test(text) ? String(Number(text)) : text)
  const changed = typed.map((mark) => ({ ...mark, points: shortest(mark.points) })).filter(({ points, comment, was }) => points !== was?.points || comment !== was.comment)
  if (changed.length === 0) return 0

  return inTransaction(ctx, async (ctx) => {
    const query = (await answers(ctx, activity, null)).where('quiz_answers.id', '=', oneOf(changed.map((mark) => mark.id)))
    // Held first, so that what is compared below is what will be replaced.
    await query.select('quiz_attempts.id').orderBy('quiz_attempts.id').forUpdate('quiz_attempts').execute()
    const rows = new Map(((await query.selectAll('quiz_answers').execute()) as Answer[]).map((answer) => [answer.id, answer]))
    const field = (id: number) => `marks.${id}.points`

    const wrong: Record<string, string> = {}
    for (const { id, points, was } of changed) {
      const answer = found(rows.get(id))
      const now = stored(answer)
      const problem =
        was && (now.points !== was.points || now.comment !== was.comment)
          ? `Someone else marked this after you opened the page: ${now.points || 'no mark'}. Save again to use yours instead.`
          : markProblem(points, answer.max_points, needsMark(answer))
      if (problem) wrong[field(id)] = problem
    }
    if (Object.keys(wrong).length > 0) fieldErrors(wrong)

    const byAttempt = Map.groupBy(changed, (mark) => (rows.get(mark.id) as Answer).quiz_attempt_id)
    for (const [id, marks] of [...byAttempt].toSorted(([one], [other]) => one - other)) await markAnswers(ctx, { id }, marks, field)
    return changed.length
  })
}
