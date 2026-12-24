import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { type Lesson, showsScore } from './attempts.ts'
import { textsOf } from './reports.ts'

/** What one person did in lessons, for the copy of their own data. Scores and comments only when they may see them already. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const attempts = await ctx.db.selectFrom('lesson_attempts').selectAll().where('user_id', '=', userId).orderBy('id').execute()
  const ids = [...new Set(attempts.map((attempt) => attempt.activity_id))]
  const [activities, settings, answers] = await Promise.all([
    ctx.db.selectFrom('activities').selectAll().where('id', '=', oneOf(ids)).execute(),
    ctx.db.selectFrom('lessons').selectAll().where('activity_id', '=', oneOf(ids)).execute(),
    ctx.db
      .selectFrom('lesson_answers')
      .innerJoin('lesson_pages', 'lesson_pages.id', 'lesson_answers.lesson_page_id')
      .select(['lesson_attempt_id', 'lesson_pages.title', 'response', 'feedback'])
      .where('lesson_attempt_id', '=', oneOf(attempts.map((attempt) => attempt.id)))
      .where('max_points', 'is not', null)
      .orderBy('lesson_answers.id')
      .execute(),
  ])
  const byAttempt = Map.groupBy(answers, (answer) => answer.lesson_attempt_id)
  const lessons = new Map<number, { title: string; released: boolean }>()
  for (const activity of activities) {
    const own = settings.find((row) => row.activity_id === activity.id)
    if (activity.deleted_at || !own) continue
    lessons.set(activity.id, { title: activity.title, released: await showsScore(ctx, { activity, settings: own as Lesson['settings'] }, userId) })
  }

  return {
    lesson_attempts: attempts.map((attempt) => {
      const { title = null, released = false } = lessons.get(attempt.activity_id) ?? {}
      return {
        lesson: title,
        number: attempt.number,
        started_at: attempt.started_at,
        finished_at: attempt.finished_at,
        percent: released ? attempt.percent : null,
        answers: (byAttempt.get(attempt.id) ?? []).map((answer) => ({ question: answer.title, answer: textsOf(answer), feedback: released ? answer.feedback : null })),
      }
    }),
  }
}
