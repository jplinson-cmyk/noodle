import { type Expression, type SqlBool, sql } from 'kysely'
import type { Question } from '../../../shared/questions.ts'
import { numbersOf } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { type Key, points, snapshot, type Version } from '../questions/engine.ts'
import { latestVersions, slotsOf } from './draw.ts'
import { grade } from './grading.ts'
import type { Answer, Attempt } from './rows.ts'

/** Marks finished attempts again with the questions as they are now. Marks a person gave stay. */

export type Change = { name: string; attempt: number; question: string; from: number | null; to: number | null }

/** The most changed marks a page gets. */
const mostListed = 200
const together = 50

/** reachable: for .where() on 'quiz_attempts'. only: these of them, or null for all. save: false only says what would change. */
export async function regrade(
  ctx: PersonContext,
  activity: Activity,
  reachable: Expression<SqlBool>,
  only: number[] | null,
  save: boolean,
): Promise<{ count: number; rows: Change[] }> {
  const slots = new Map((await slotsOf(ctx, activity.id)).map((slot) => [slot.position, slot]))
  let finished = ctx.db.selectFrom('quiz_attempts').select('id').where(reachable).where('status', 'in', ['submitted', 'graded'])
  if (only) finished = finished.where('id', '=', oneOf(only))
  const chosen = await finished.orderBy('id').execute()
  const changes: Change[] = []

  for (let start = 0; start < chosen.length; start += together) {
    const ids = chosen.slice(start, start + together).map((attempt) => attempt.id)
    await inTransaction(ctx, async (ctx) => {
      // Held before the answers are read, so a mark that a person gives meanwhile is not lost.
      const some = ctx.db.selectFrom('quiz_attempts').select(['id', 'user_id', 'number', 'behaviour']).where('id', '=', oneOf(ids)).orderBy('id')
      const attempts = (await (save ? some.forUpdate() : some).execute()) as Pick<Attempt, 'id' | 'user_id' | 'number' | 'behaviour'>[]
      const rows = (await ctx.db.selectFrom('quiz_answers').selectAll().where('quiz_attempt_id', '=', oneOf(ids)).orderBy('position').execute()) as Answer[]
      const people = await ctx.db
        .selectFrom('users')
        .select(['id', 'name'])
        .where('id', '=', oneOf(attempts.map((attempt) => attempt.user_id)))
        .execute()
      const latest = await latestVersions(ctx, [...new Set(rows.map((answer) => answer.question_id))])
      const nameOf = new Map(people.map((person) => [person.id, person.name]))
      const answers = Map.groupBy(rows, (answer) => answer.quiz_attempt_id)
      const renewed: Answer[] = []

      for (const attempt of attempts) {
        const own = answers.get(attempt.id) ?? []
        const numbers = numbersOf(own.map((answer) => answer.question.type))
        for (const [index, answer] of own.entries()) {
          if (answer.marked_by !== null || answer.question.type === 'description') continue
          const slot = slots.get(answer.slot ?? 0)
          const same = slot !== undefined && (slot.question_id === null || slot.question_id === answer.question_id)
          const version = same && slot.question_id !== null && slot.type !== null ? (slot as Version) : latest.get(answer.question_id)
          const next = { ...answer, max_points: same ? slot.mark : answer.max_points, answer_key: (version && keyFor(answer.question, version)) ?? answer.answer_key }
          const to = points(next, attempt.behaviour)

          // Below 0.005 it is the same mark, saved before more than 2 decimals were kept.
          const moved = (answer.points === null) !== (to === null) || Math.abs((answer.points ?? 0) - (to ?? 0)) >= 0.005
          if (moved) changes.push({ name: nameOf.get(attempt.user_id) ?? '', attempt: attempt.number, question: numbers[index] as string, from: answer.points, to })
          if (moved || next.max_points !== answer.max_points || JSON.stringify(next.answer_key) !== JSON.stringify(answer.answer_key)) renewed.push(next)
        }
      }
      if (!save || renewed.length === 0) return

      await sql`update quiz_answers set max_points = fresh.max_points, answer_key = fresh.answer_key::json, updated_at = ${new Date()}::timestamp
        from unnest(${renewed.map((one) => one.id)}::bigint[], ${renewed.map((one) => one.max_points)}::numeric[],
          ${renewed.map((one) => JSON.stringify(one.answer_key))}::text[]) as fresh (id, max_points, answer_key)
        where quiz_answers.id = fresh.id`.execute(ctx.db)
      for (const id of new Set(renewed.map((one) => one.quiz_attempt_id))) await grade(ctx, id)
    })
  }

  if (save) await audit(ctx, 'quiz.regraded', { subject: ['activity', activity.id], courseId: activity.course_id, data: { changed: changes.length } })
  return { count: changes.length, rows: changes.slice(0, mostListed) }
}

/** Null when the new version asks something else, such as other choices. Then the key the student had stays. */
function keyFor(question: Question, version: Version): Key | null {
  // Every attempt has its own numbers in a calculated question, so its key cannot be made again.
  if (version.type !== question.type || version.type === 'calculated') return null
  const fresh = snapshot(version)
  return shapeOf(fresh.question) === shapeOf(question) ? fresh.answer_key : null
}

type Part = { id: string; options?: { id: string }[] | null }

/** What a student can choose from, whatever the order. */
const shapeOf = (question: Question): string =>
  JSON.stringify(
    [question.options, question.stems, question.items, question.gaps].map((part) =>
      ((part ?? []) as Part[]).map((one) => `${one.id}:${(one.options ?? []).map((option) => option.id).toSorted()}`).toSorted(),
    ),
  )
