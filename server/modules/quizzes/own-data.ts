import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'

/** What one person did in quizzes, for the copy of their own data. Marks are in the gradebook part. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const attempts = await ctx.db
    .selectFrom('quiz_attempts')
    .innerJoin('activities', 'activities.id', 'quiz_attempts.activity_id')
    .select(['quiz_attempts.id', 'activities.title', 'activities.deleted_at', 'quiz_attempts.number', 'quiz_attempts.started_at', 'quiz_attempts.submitted_at'])
    .where('quiz_attempts.user_id', '=', userId)
    .orderBy('quiz_attempts.id')
    .execute()
  const answers = await ctx.db
    .selectFrom('quiz_answers')
    .select(['quiz_attempt_id', 'response'])
    .where('quiz_attempt_id', '=', oneOf(attempts.map((attempt) => attempt.id)))
    .orderBy('position')
    .execute()
  const byAttempt = Map.groupBy(answers, (answer) => answer.quiz_attempt_id)
  return {
    quiz_attempts: attempts.map(({ id, title, deleted_at, number, started_at, submitted_at }) => ({
      ...{ quiz: deleted_at ? null : title, number, started_at, submitted_at },
      answers: (byAttempt.get(id) ?? []).map((answer) => answer.response),
    })),
  }
}
