import { sql } from 'kysely'
import { type Choice, isChoice, type Question } from '../../../shared/questions.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { grade } from '../quizzes/grading.ts'
import { type Key, Mistake, snapshot, type Version } from './engine.ts'
import { keyFor } from './formula.ts'

/** Applies a corrected answer key to the attempts of one quiz that started before the correction. Marks a person gave stay. */
export async function remark(ctx: Context, quiz: Pick<Activity, 'id' | 'course_id'>, questionId: number, version: Version) {
  return inTransaction(ctx, async (ctx) => {
    // The attempts before their answers, as when one answer is marked. The other order can deadlock.
    const attempts = await ctx.db
      .selectFrom('quiz_attempts')
      .select(['id', 'status'])
      .where('activity_id', '=', quiz.id)
      .where(({ exists, selectFrom }) => exists(selectFrom('quiz_answers').select('id').whereRef('quiz_attempt_id', '=', 'quiz_attempts.id').where('question_id', '=', questionId)))
      .orderBy('id')
      .forUpdate()
      .execute()
    const answers = await ctx.db
      .selectFrom('quiz_answers')
      .innerJoin('quiz_attempts', 'quiz_attempts.id', 'quiz_answers.quiz_attempt_id')
      .select(['quiz_answers.id', 'quiz_answers.quiz_attempt_id', 'quiz_answers.question', 'quiz_answers.marked_by'])
      .select(sql<Record<string, number> | null>`quiz_answers.answer_key->'values'`.as('values'))
      .where('quiz_attempts.activity_id', '=', quiz.id)
      .where('quiz_answers.question_id', '=', questionId)
      .orderBy('quiz_answers.id')
      .execute()

    const newKey = keyMaker(version)
    const automatic = answers.filter((answer) => answer.marked_by === null)
    const updated = automatic.flatMap((answer) => {
      const key = newKey(answer.question as unknown as Question, answer.values)
      return key ? [{ ...answer, key: JSON.stringify(key) }] : []
    })
    if (updated.length > 0) {
      await sql`update quiz_answers set answer_key = fresh.key::json, updated_at = ${new Date()}::timestamp
        from unnest(${updated.map((one) => one.id)}::bigint[], ${updated.map((one) => one.key)}::text[]) as fresh (id, key) where quiz_answers.id = fresh.id`.execute(ctx.db)
    }
    const changed = new Set(updated.map((one) => one.quiz_attempt_id))
    for (const { id, status } of attempts) if (changed.has(id) && (status === 'submitted' || status === 'graded')) await grade(ctx, id)

    const result = { updated: updated.length, by_hand: answers.length - automatic.length, changed: automatic.length - updated.length }
    await audit(ctx, 'question.remarked', { subject: ['activity', quiz.id], courseId: quiz.course_id, data: { question_id: questionId, ...result } })
    return result
  })
}

/** Gives the new key for what one student saw, or null when it cannot mark that. */
function keyMaker(version: Version): (shown: Question, values: Record<string, number> | null) => Key | null {
  if (version.type === 'calculated') {
    return (_, values) => {
      if (!values) return null
      try {
        // The corrected formula with the numbers this student got.
        return { ...keyFor(version.answer_key as Key, values), explanation: version.general_feedback }
      } catch (error) {
        // It uses a number this student never got.
        if (error instanceof Mistake) return null
        throw error
      }
    }
  }
  const { question, answer_key: key } = snapshot(version)
  return (shown) => (fits(question, key, shown) ? key : null)
}

/** Whether the new key can mark what the student saw: the same type, and every part the key names was there. */
function fits(now: Question, key: Key, shown: Question): boolean {
  if (now.type !== shown.type) return false
  const ids = (list: Choice[] = []) => new Set(list.map((one) => one.id))
  const texts = (list: Choice[] = []) => JSON.stringify(list.map(({ id, text }) => [id, text]).sort())
  if (isChoice(now.type) || now.type === 'true_false') return (key.correct ?? []).every((id) => ids(shown.options).has(id))
  if (now.type === 'matching') return texts(now.stems) === texts(shown.stems) && Object.values(key.pairs ?? {}).every((id) => ids(shown.options).has(id))
  if (now.type === 'ordering') return texts(now.items) === texts(shown.items)
  const gaps = ({ gaps = [] }: Question) => JSON.stringify(gaps.map((gap) => [gap.id, gap.kind, texts(gap.options)]))
  return gaps(now) === gaps(shown)
}
