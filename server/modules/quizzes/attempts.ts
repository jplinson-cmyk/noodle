import { compare } from 'bcryptjs'
import { type Expression, type SqlBool, sql } from 'kysely'
import type { Response } from '../../../shared/questions.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, refuse } from '../../core/errors.ts'
import { files as store } from '../../core/files.ts'
import * as limiter from '../../core/limits.ts'
import { log } from '../../core/log.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { isPast } from '../../rights/facts.ts'
import { quizAttempt } from '../../rights/index.ts'
import { type Drawn, draw, problem } from './draw.ts'
import { copyFiles } from './essay-files.ts'
import { grade } from './grading.ts'
import { type Limits, limitsFor } from './limits.ts'
import { type Answer, type Attempt, activityOf, answersOf, findAttempt, type Quiz, quizOf } from './rows.ts'

/** The only writer of attempts. The answers in them are in answers.ts. Callers ask for the right first. */

const earliest = (...moments: (Date | null | undefined)[]): Date | null => moments.filter((moment) => moment != null).toSorted((a, b) => Number(a) - Number(b))[0] ?? null
const isTaken = (error: unknown): boolean => (error as { code?: string }).code === '23505'

// ---- Start

/** The open attempt of this student, or a new one with the questions as they are now. */
export async function start(ctx: PersonContext, activity: Activity, password: string): Promise<Attempt> {
  // Outside the transaction, so refusing a new attempt does not undo this one ending.
  const running = await current(ctx, activity.id, ctx.user.id)
  if (running) return running

  const quiz = await quizOf(ctx, activity.id)
  const limits = (await limitsFor(ctx, activity, quiz, [ctx.user.id]))(ctx.user.id)
  await checkPassword(ctx, activity.id, limits.passwords, password)
  try {
    return await inTransaction(ctx, (ctx) => begin(ctx, activity, quiz, limits))
  } catch (error) {
    if (!isTaken(error)) throw error
    // Another click got in first.
    return (await current(ctx, activity.id, ctx.user.id)) ?? conflict('This attempt was started in another window. Load the page again.')
  }
}

/** The open attempt of a student. One whose time is up is closed, not returned. */
export async function current(ctx: Context, activityId: number, userId: number): Promise<Attempt | null> {
  const attempt = await ctx.db
    .selectFrom('quiz_attempts')
    .selectAll()
    .where('activity_id', '=', activityId)
    .where('user_id', '=', userId)
    .where('status', '=', 'in_progress')
    .executeTakeFirst()
  if (!attempt) return null
  const now = await settle(ctx, attempt as Attempt)
  return now.status === 'in_progress' ? now : null
}

async function checkPassword(ctx: PersonContext, activityId: number, hashes: string[], password: string): Promise<void> {
  if (hashes.length === 0) return
  const key = `quiz-password|${activityId}|${ctx.user.id}`
  if (limiter.waitFor(key, 10) > 0) fieldErrors({ password: 'Too many tries. Wait a minute and try again.' })
  // Counted before it is checked, so that many at once do not slip through.
  limiter.hit(key, 60)
  for (const hash of hashes) if (password !== '' && (await compare(password, hash))) return limiter.forget(key)
  fieldErrors({ password: 'That is not the password of this quiz.' })
}

async function begin(ctx: PersonContext, activity: Activity, quiz: Quiz, limits: Limits): Promise<Attempt> {
  // One query, so a second click cannot slip in between the checks below.
  const attempts = (await ctx.db
    .selectFrom('quiz_attempts')
    .selectAll()
    .where('activity_id', '=', activity.id)
    .where('user_id', '=', ctx.user.id)
    .orderBy('number')
    .execute()) as Attempt[]
  const running = attempts.find((attempt) => attempt.status === 'in_progress')
  if (running) return running
  const why = await refusal(ctx, activity, quiz, limits, attempts)
  if (why) refuse(why)

  const now = new Date()
  const last = attempts.at(-1)
  const attempt = (await ctx.db
    .insertInto('quiz_attempts')
    .values({
      activity_id: activity.id,
      user_id: ctx.user.id,
      number: (last?.number ?? 0) + 1,
      status: 'in_progress',
      behaviour: quiz.behaviour,
      started_at: now,
      expires_at: endOf(limits, await courseEnd(ctx, activity), now),
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow()) as Attempt

  // Building on the last attempt keeps its questions, so the answers still belong to them.
  const rows: Begun[] = quiz.builds_on_last && last ? await again(ctx, last, attempt) : await draw(ctx, activity, quiz.shuffle_within, ctx.user.id)
  await ctx.db
    .insertInto('quiz_answers')
    .values(
      rows.map(({ question, answer_key, response, ...row }) => ({
        ...row,
        quiz_attempt_id: attempt.id,
        question: JSON.stringify(question),
        answer_key: JSON.stringify(answer_key),
        response: response ? JSON.stringify(response) : null,
        created_at: now,
        updated_at: now,
      })),
    )
    .execute()
  await audit(ctx, 'attempt.started', { subject: ['quiz_attempt', attempt.id], courseId: activity.course_id })
  return attempt
}

type Begun = Omit<Drawn, 'slot' | 'answer_key'> & { slot: number | null; answer_key: Answer['answer_key']; response?: Response | null }

async function again(ctx: PersonContext, last: Attempt, attempt: Attempt): Promise<Begun[]> {
  const answers = await answersOf(ctx, last.id)
  const responses = await copyFiles(
    ctx,
    attempt,
    answers.map((answer) => answer.response),
  )
  return answers.map(({ question_id, slot, position, page, heading, max_points, question, answer_key }, index) => ({
    ...{ question_id, slot, position, page, heading, max_points, question, answer_key },
    response: responses[index] ?? null,
  }))
}

/** Why this student cannot start another attempt, or null when they can. attempts: theirs, the oldest first. */
export async function refusal(ctx: Context, activity: Activity, quiz: Quiz, limits: Limits, attempts: Pick<Attempt, 'submitted_at'>[]): Promise<string | null> {
  if (limits.attempts !== null && attempts.length >= limits.attempts) return 'No more attempts are allowed.'

  const delay = attempts.length === 1 ? quiz.delay_first_seconds : quiz.delay_later_seconds
  const ended = attempts.at(-1)?.submitted_at
  const next = delay && ended ? new Date(ended.getTime() + delay * 1000) : null
  if (next && !isPast(next)) {
    return limits.closesAt && next >= limits.closesAt
      ? 'You cannot attempt this quiz again: it closes before your waiting time is over.'
      : `You must wait until ${await time.show(ctx, next)} to re-attempt.`
  }
  return (await problem(ctx, activity)) === null ? null : 'This quiz is not ready yet.'
}

const endOf = (limits: Limits, courseEndsAt: Date | null, from: Date): Date | null =>
  earliest(limits.minutes ? new Date(from.getTime() + limits.minutes * 60_000) : null, limits.closesAt, courseEndsAt)

const courseEnd = async (ctx: Context, activity: Pick<Activity, 'course_id'>): Promise<Date | null> =>
  found(await ctx.db.selectFrom('courses').select('ends_at').where('id', '=', activity.course_id).executeTakeFirst()).ends_at

// ---- The end

/** Ends the attempt and marks what was saved. Doing it twice changes nothing. */
export async function submit(ctx: Context, attempt: Attempt): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    if (!(await finish(ctx, attempt, 'submitted'))) return
    await grade(ctx, attempt.id)
    const activity = await activityOf(ctx, attempt.activity_id)
    await completion.record(ctx, activity, attempt.user_id, 'submitted')
    await audit(ctx, 'attempt.submitted', { subject: ['quiz_attempt', attempt.id], courseId: activity.course_id })
  })
}

async function abandon(ctx: Context, attempt: Attempt): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    if (!(await finish(ctx, attempt, 'abandoned'))) return
    const { course_id } = await activityOf(ctx, attempt.activity_id)
    await audit(ctx, 'attempt.abandoned', { subject: ['quiz_attempt', attempt.id], courseId: course_id })
  })
}

/** False when it was already over. */
async function finish(ctx: Context, attempt: Attempt, status: Attempt['status']): Promise<boolean> {
  const now = new Date()
  const { numUpdatedRows } = await ctx.db
    .updateTable('quiz_attempts')
    .set({ status, submitted_at: earliest(now, await quizAttempt.deadline(ctx, attempt)), updated_at: now })
    .where('id', '=', attempt.id)
    .where('status', '=', 'in_progress')
    .executeTakeFirst()
  return numUpdatedRows > 0
}

/** The attempt as it is now. One whose time is up is closed first: submitted or not counted, as the quiz says. */
export async function settle(ctx: Context, attempt: Attempt): Promise<Attempt> {
  if (attempt.status !== 'in_progress' || !isPast(await quizAttempt.deadline(ctx, attempt))) return attempt
  const { time_expiry_action } = await quizOf(ctx, attempt.activity_id)
  await (time_expiry_action === 'submit' ? submit : abandon)(ctx, attempt)
  return findAttempt(ctx, attempt.id)
}

/** In the grace period: it can still be submitted, but not changed. */
export const isLate = async (ctx: Context, attempt: Attempt): Promise<boolean> =>
  attempt.status === 'in_progress' && isPast(await quizAttempt.endsAt(ctx, attempt)) && !isPast(await quizAttempt.deadline(ctx, attempt))

/** Closes every attempt whose time is up. Those of a deleted activity or course wait until it is restored. Returns how many. */
export async function expireOverdue(ctx: Context): Promise<number> {
  const over = sql<Date>`${new Date()}::timestamp - make_interval(secs => case when quizzes.time_expiry_action = 'grace' then coalesce(quizzes.grace_seconds, 86400) else 0 end)`
  const attempts = (await ctx.db
    .selectFrom('quiz_attempts')
    .innerJoin('quizzes', 'quizzes.activity_id', 'quiz_attempts.activity_id')
    .innerJoin('activities', 'activities.id', 'quiz_attempts.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .selectAll('quiz_attempts')
    .where('quiz_attempts.status', '=', 'in_progress')
    .where('activities.deleted_at', 'is', null)
    .where('courses.deleted_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('quiz_attempts.expires_at', '<=', over),
        eb('activities.closes_at', '<=', over),
        eb('courses.ends_at', '<=', over),
        eb.exists(eb.selectFrom('quiz_overrides as o').select('o.id').whereRef('o.activity_id', '=', 'quiz_attempts.activity_id').where('o.closes_at', '<=', over)),
      ]),
    )
    .orderBy('quiz_attempts.id')
    .execute()) as Attempt[]

  let closed = 0
  for (const attempt of attempts) {
    try {
      if ((await settle(ctx, attempt)).status !== 'in_progress') closed++
    } catch (error) {
      // One bad attempt must not hold up the rest.
      log.error('An attempt whose time is up could not be closed.', { error, attempt: attempt.id })
    }
  }
  return closed
}

/** Gives open attempts their end again, after the dates, the time limit or an override of the quiz changed. who: only these people. */
export async function retime(ctx: Context, activity: Activity, who?: Expression<SqlBool>): Promise<void> {
  let running = ctx.db.selectFrom('quiz_attempts').select(['id', 'user_id', 'started_at']).where('activity_id', '=', activity.id).where('status', '=', 'in_progress')
  if (who) running = running.where(who)
  const attempts = await running.orderBy('id').forUpdate().execute()
  if (attempts.length === 0) return

  const [quiz, courseEndsAt] = await Promise.all([quizOf(ctx, activity.id), courseEnd(ctx, activity)])
  const limits = await limitsFor(
    ctx,
    activity,
    quiz,
    attempts.map((attempt) => attempt.user_id),
  )
  const ends = attempts.map(({ user_id, started_at }) => endOf(limits(user_id), courseEndsAt, started_at)?.toISOString().slice(0, 19) ?? null)
  await sql`update quiz_attempts set expires_at = ends.at, updated_at = ${new Date()}::timestamp
    from unnest(${attempts.map((attempt) => attempt.id)}::bigint[], ${ends}::timestamp[]) as ends (id, at)
    where quiz_attempts.id = ends.id`.execute(ctx.db)
  // The dates of these people were read before the change.
  ctx.memo.clear()
}

/** Attempts with their answers and files. */
export async function erase(ctx: Context, ids: number[]): Promise<void> {
  if (ids.length === 0) return
  await store.remove(ctx, ...(await store.of(ctx, 'quiz_attempt', ids)))
  await ctx.db.deleteFrom('quiz_answers').where('quiz_attempt_id', '=', oneOf(ids)).execute()
  await ctx.db.deleteFrom('quiz_attempts').where('id', '=', oneOf(ids)).execute()
}
