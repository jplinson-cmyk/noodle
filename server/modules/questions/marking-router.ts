import { z } from 'zod'
import { type AttemptStatus, everythingShown, type MarkInput, markInput, markProblem, typedMark } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, isYes, quizAttempt, activity as rights } from '../../rights/index.ts'
import { markAnswers, needsMark } from '../quizzes/grading.ts'
import { reachable } from '../quizzes/reports.ts'
import { staff } from '../quizzes/router.ts'
import { type Answer, type Attempt, activityOf, answersOf, findAttempt, hold, sums } from '../quizzes/rows.ts'
import { review } from './engine.ts'

/** The list of attempts at a quiz, and the page where one of them is marked as a whole. */

const id = z.number().int().min(0)
const perPage = 25

async function markable(ctx: PersonContext, attemptId: number): Promise<Attempt> {
  const attempt = await findAttempt(ctx, attemptId)
  allow(await quizAttempt.mark(ctx, attempt))
  return attempt
}

/** Text between questions has nothing to mark. */
const hasMark = (answer: Answer): boolean => answer.question.type !== 'description'
const stored = (answer: Answer): MarkInput => ({ points: typedMark(answer.points), comment: answer.feedback ?? '' })
const storedIn = (answers: Answer[]): Record<string, MarkInput> => Object.fromEntries(answers.filter(hasMark).map((answer) => [answer.id, stored(answer)]))

/** The oldest other attempt that needs a mark and that this person may mark. Never their own. */
async function nextFor(ctx: PersonContext, activity: Activity, attemptId: number): Promise<number | null> {
  const next = await ctx.db
    .selectFrom('quiz_attempts')
    .select('id')
    .where(await reachable(ctx, activity))
    .where('status', '=', 'submitted')
    .where('id', '!=', attemptId)
    .where('user_id', '!=', ctx.user.id)
    .orderBy('submitted_at')
    .orderBy('id')
    .limit(1)
    .executeTakeFirst()
  return next?.id ?? null
}

const markers = async (ctx: Context, attemptId: number): Promise<Map<number, string>> =>
  new Map(
    (
      await ctx.db
        .selectFrom('quiz_answers')
        .innerJoin('users', 'users.id', 'quiz_answers.marked_by')
        .select(['users.id', 'users.name'])
        .distinct()
        .where('quiz_answers.quiz_attempt_id', '=', attemptId)
        .execute()
    ).map((one) => [one.id, one.name]),
  )

const typed = markInput.extend({ id, before: markInput })

/** What to store. Somebody else can have marked since the page was opened: a field left alone takes the newer value, one that both changed needs a second save. */
function merged(answers: Answer[], marks: z.infer<typeof typed>[]): ({ id: number } & MarkInput)[] {
  const known = new Map(answers.filter(hasMark).map((answer) => [answer.id, answer]))
  const wrong: Record<string, string> = {}
  const result = marks.map(({ id, points, comment, before }) => {
    const answer = found(known.get(id))
    const now = stored(answer)
    const mark = { id, points: points === before.points ? now.points : points, comment: comment === before.comment ? now.comment : comment }
    const newer = (field: 'points' | 'comment') => now[field] !== before[field] && now[field] !== mark[field]
    const problem = newer('points')
      ? `This mark is now ${now.points || 'empty'}. It changed after you opened the page. Save again to use yours instead.`
      : markProblem(mark.points, answer.max_points, needsMark(answer))
    if (problem) wrong[`marks.${id}.points`] = problem
    if (newer('comment')) wrong[`marks.${id}.comment`] = 'This feedback changed after you opened the page. Save again to replace it with yours.'
    return mark
  })
  if (Object.keys(wrong).length > 0) fieldErrors(wrong)
  return result
}

export const markingRouter = router({
  list: person
    .input(z.object({ activityId: id, status: z.enum(['', 'submitted', 'graded', 'in_progress', 'abandoned']).catch(''), page: z.number().int().min(1).max(1_000_000).catch(1) }))
    .query(async ({ ctx, input }) => {
      const activity = await staff(ctx, input.activityId)
      let query = ctx.db.selectFrom('quiz_attempts').where(await reachable(ctx, activity))
      if (input.status !== '') query = query.where('quiz_attempts.status', '=', input.status)
      const { total } = await query.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const page = Math.min(input.page, Math.max(1, Math.ceil(total / perPage)))
      const rows = await query
        .innerJoin('users', 'users.id', 'quiz_attempts.user_id')
        .select([
          'quiz_attempts.id',
          'quiz_attempts.user_id',
          'quiz_attempts.number',
          'quiz_attempts.status',
          'quiz_attempts.started_at',
          'quiz_attempts.submitted_at',
          'users.name',
        ])
        .select([sums().earned.as('earned'), sums().possible.as('possible')])
        .orderBy('quiz_attempts.started_at', 'desc')
        .orderBy('quiz_attempts.id', 'desc')
        .limit(perPage)
        .offset((page - 1) * perPage)
        .execute()
      return {
        title: activity.title,
        courseId: activity.course_id,
        canChange: isYes(await rights.update(ctx, activity)),
        total,
        page,
        perPage,
        rows: rows.map(({ user_id, status, ...row }) => ({ ...row, status: status as AttemptStatus, own: user_id === ctx.user.id })),
      }
    }),

  attempt: person.input(z.object({ attemptId: id })).query(async ({ ctx, input }) => {
    const attempt = await markable(ctx, input.attemptId)
    const activity = await activityOf(ctx, attempt.activity_id)
    const [student, answers, names, next, canChange] = await Promise.all([
      ctx.db.selectFrom('users').select('name').where('id', '=', attempt.user_id).executeTakeFirstOrThrow(),
      answersOf(ctx, attempt.id),
      markers(ctx, attempt.id),
      nextFor(ctx, activity, attempt.id),
      rights.update(ctx, activity),
    ])
    return {
      quiz: { id: activity.id, title: activity.title, courseId: activity.course_id, canChange: isYes(canChange) },
      student: student.name,
      number: attempt.number,
      submitted_at: attempt.submitted_at,
      finished: attempt.status !== 'in_progress',
      hasNext: next !== null,
      answers: answers.map((answer) => ({
        id: answer.id,
        max_points: answer.max_points,
        needsMark: answer.points === null,
        marker: answer.marked_by === null ? null : (names.get(answer.marked_by) ?? 'a person'),
        information: answer.answer_key?.grader_info?.trim() ?? '',
        review: review(answer.question, answer.answer_key, answer.response, everythingShown),
      })),
      marks: storedIn(answers),
    }
  }),

  /** next: the attempt to mark after this one, or null when nothing waits. */
  save: person.input(z.object({ attemptId: id, marks: z.array(typed).max(1000) })).mutation(async ({ ctx, input }) => {
    const { id: attemptId, activity_id } = await markable(ctx, input.attemptId)
    const status = await inTransaction(ctx, async (ctx) => {
      // Held first, so that what is compared is what will be replaced.
      if ((await hold(ctx, attemptId)).status === 'in_progress') missing()
      await markAnswers(ctx, { id: attemptId }, merged(await answersOf(ctx, attemptId), input.marks), (id) => `marks.${id}.points`)
      return (await findAttempt(ctx, attemptId)).status
    })
    return {
      message: status === 'graded' ? 'Marks saved. This attempt is fully marked.' : 'Marks saved. Some answers still need a mark.',
      next: await nextFor(ctx, await activityOf(ctx, activity_id), attemptId),
      marks: storedIn(await answersOf(ctx, attemptId)),
    }
  }),
})
