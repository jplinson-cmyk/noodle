import { type Selectable, sql } from 'kysely'
import type { Behaviour, Question, Response } from '../../../shared/questions.ts'
import type { AttemptStatus, GradingMethod, ReviewGrid } from '../../../shared/quizzes.ts'
import type { Activity, Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import type { DB } from '../../db/types.ts'
import type { Key, Try } from '../questions/engine.ts'

/** The rows of a quiz, with the real types of their words and JSON. */

type Typed<Table extends keyof DB, Known> = Omit<Selectable<DB[Table]>, keyof Known> & Known

export type Quiz = Typed<
  'quizzes',
  { grading_method: GradingMethod; behaviour: Behaviour; time_expiry_action: 'submit' | 'grace' | 'abandon'; navigation: 'free' | 'sequential'; review: Partial<ReviewGrid> | null }
>
export type Attempt = Typed<'quiz_attempts', { status: AttemptStatus; behaviour: Behaviour }>

/** question: as this student saw it. slot: its place in the quiz, the same for every student. position and page: where this student saw it. state: null while it is open. */
export type Answer = Typed<'quiz_answers', { question: Question; answer_key: Key | null; response: Response | null; tries: Try[] | null }>
/** For pages of an open attempt: without the key it cannot leave the server by accident. */
export type KeylessAnswer = Omit<Answer, 'answer_key'>

export async function quizOf(ctx: Context, activityId: number): Promise<Quiz> {
  return found(await ctx.db.selectFrom('quizzes').selectAll().where('activity_id', '=', activityId).executeTakeFirst()) as Quiz
}

/** Decimal places for the marks of questions. */
export const markDecimals = (quiz: Pick<Quiz, 'decimals_marks' | 'decimals_grade'>): number => quiz.decimals_marks ?? quiz.decimals_grade

export async function findAttempt(ctx: Context, id: number): Promise<Attempt> {
  return found(await ctx.db.selectFrom('quiz_attempts').selectAll().where('id', '=', id).executeTakeFirst()) as Attempt
}

/** Locks an attempt until the end of the transaction. Whoever changes answers or marks does this first, so that two people wait for each other. */
export async function hold(ctx: Context, id: number): Promise<Attempt> {
  return found(await ctx.db.selectFrom('quiz_attempts').selectAll().where('id', '=', id).forUpdate().executeTakeFirst()) as Attempt
}

/** In the order this student saw them. */
export async function answersOf(ctx: Context, attemptId: number): Promise<Answer[]> {
  return (await ctx.db.selectFrom('quiz_answers').selectAll().where('quiz_attempt_id', '=', attemptId).orderBy('position').execute()) as Answer[]
}

const keyless = [
  'id',
  'quiz_attempt_id',
  'position',
  'question_id',
  'slot',
  'page',
  'heading',
  'question',
  'max_points',
  'points',
  'response',
  'feedback',
  'marked_by',
  'flagged',
  'tries',
  'state',
  'created_at',
  'updated_at',
] as const

export async function openAnswers(ctx: Context, attemptId: number): Promise<KeylessAnswer[]> {
  return (await ctx.db.selectFrom('quiz_answers').select(keyless).where('quiz_attempt_id', '=', attemptId).orderBy('position').execute()) as KeylessAnswer[]
}

/** The activity of an attempt with its course, deleted ones too: marks of a quiz that is gone still follow its answers. */
export async function activityOf(ctx: Context, id: number): Promise<Activity> {
  return found(await ctx.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirst())
}

/** The whole row, as the gradebook wants it. */
export const courseOf = async (ctx: Context, { course_id }: Pick<Activity, 'course_id'>): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', course_id).executeTakeFirst())

/** The marks of an attempt added up, for a query on quiz_attempts. */
export const sums = (attemptId = 'quiz_attempts.id') => ({
  earned: sql<number | null>`(select sum(points) from quiz_answers where quiz_attempt_id = ${sql.ref(attemptId)})`,
  possible: sql<number | null>`(select sum(max_points) from quiz_answers where quiz_attempt_id = ${sql.ref(attemptId)})`,
})

/** The part of the marks an attempt earned, 0 to 1. Null while something in it waits for a mark, or when it has no marks. */
export const shareOf = (attempt: { status: string; earned: number | null; possible: number | null }): number | null =>
  attempt.status === 'graded' && attempt.possible ? (attempt.earned ?? 0) / attempt.possible : null

/** The page numbers of an attempt without gaps: screen 1 shows the first of these. */
export const pagesOf = (answers: { page: number }[]): number[] => [...new Set(answers.map((answer) => answer.page))].sort((a, b) => a - b)
