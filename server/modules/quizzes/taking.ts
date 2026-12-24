import { bandFor, countdownSeconds, numbersOf, type OpenAnswer, type Over, type PanelItem, type QuestionState, type Shown } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { limit } from '../../core/groups.ts'
import { findCourse, isFuture, isPast } from '../../rights/facts.ts'
import { allow, canMark, isYes, quizAttempt, activity as rights } from '../../rights/index.ts'
import { canCheck, countRight, feedbackFor, isBlank, type Key, points, review as reviewOf, sameResponse, stateOf } from '../questions/engine.ts'
import { stampOf } from './answers.ts'
import { current, isLate, refusal, settle, submit } from './attempts.ts'
import { problem } from './draw.ts'
import { needsMark, resultOf } from './grading.ts'
import { limitsFor } from './limits.ts'
import { type Answer, type Attempt, answersOf, findAttempt, type KeylessAnswer, markDecimals, openAnswers, pagesOf, type Quiz, quizOf, shareOf, sums } from './rows.ts'

/** What the pages of a student show. Each function asks for its right itself, because closing an attempt comes before some of the questions. */

type Seen = Pick<Answer, 'question' | 'response' | 'tries' | 'state' | 'points' | 'max_points'>

/** What this person may know about a question. */
export function knownState({ question, response, tries, state, points, max_points }: Seen, show: Pick<Shown, 'correct'>): QuestionState {
  const last = tries?.at(-1)
  const share =
    // An adaptive question stays open, so what it is worth so far is in its last try.
    last && sameResponse(last.response, response)
      ? last.fraction
      : // Attempts from before states were kept only have the mark.
        points !== null && points / Math.max(0.01, max_points)
  const known = state ?? (share === false ? null : stateOf(question, share, response))

  if (question.type === 'description') return 'information'
  if (known === 'hint') return 'hint'
  if (isBlank(response)) return 'unanswered'
  if (known === 'needs_marking') return 'needs_marking'
  return known !== null && show.correct ? (known as QuestionState) : 'answered'
}

export function panelOf(answers: (Seen & Pick<Answer, 'id' | 'page' | 'heading' | 'flagged'>)[], show: Shown): PanelItem[] {
  const numbers = numbersOf(answers.map((answer) => answer.question.type))
  const pages = pagesOf(answers)
  return answers.map((answer, index) => ({
    id: answer.id,
    number: numbers[index] as string,
    page: pages.indexOf(answer.page) + 1,
    heading: answer.heading?.trim() || null,
    state: knownState(answer, show),
    flagged: answer.flagged,
  }))
}

/** What the frame of every page of an attempt needs. */
export async function frameOf(ctx: Context, activity: Activity, quiz: Quiz, userId: number) {
  const person = quiz.show_user_picture === 'none' ? null : await ctx.db.selectFrom('users').select(['name', 'avatar_file_id']).where('id', '=', userId).executeTakeFirstOrThrow()
  return {
    activity: { id: activity.id, title: activity.title, course_id: activity.course_id },
    decimals: markDecimals(quiz),
    person: person && {
      name: person.name,
      picture: person.avatar_file_id === null ? null : files.url({ id: person.avatar_file_id }),
      size: quiz.show_user_picture === 'large' ? 100 : 35,
    },
  }
}

const activityFor = async (ctx: Context, attempt: Attempt): Promise<Activity> =>
  found(await ctx.db.selectFrom('activities').selectAll().where('id', '=', attempt.activity_id).where('deleted_at', 'is', null).executeTakeFirst())

/** An attempt this person may know about. */
async function known(ctx: Context, id: number): Promise<Attempt> {
  const attempt = await findAttempt(ctx, id)
  allow(await quizAttempt.view(ctx, attempt))
  return attempt
}

// ---- The page of the quiz: rules, start or continue, past results

export async function home(ctx: PersonContext, activity: Activity) {
  const { id: userId } = ctx.user
  // Closes one whose time is up.
  await current(ctx, activity.id, userId)
  const [quiz, course, item, bands, canTake] = await Promise.all([
    quizOf(ctx, activity.id),
    findCourse(ctx, activity.course_id).then(found),
    gradebook.findColumn(ctx, activity.id),
    ctx.db.selectFrom('quiz_feedback_bands').select(['min_percent', 'text']).where('activity_id', '=', activity.id).orderBy('min_percent', 'desc').orderBy('id').execute(),
    rights.attempt(ctx, activity).then(isYes),
  ])
  const staff = await canMark(ctx, course)
  const limits = (await limitsFor(ctx, activity, quiz, [userId]))(userId)
  const attempts = (await ctx.db
    .selectFrom('quiz_attempts')
    .selectAll()
    .select([sums().earned.as('earned'), sums().possible.as('possible')])
    .where('activity_id', '=', activity.id)
    .where('user_id', '=', userId)
    .orderBy('number')
    .execute()) as (Attempt & { earned: number | null; possible: number | null })[]
  const shown = new Map<number, Shown>()
  for (const attempt of attempts) shown.set(attempt.id, await quizAttempt.shown(ctx, attempt))

  const running = attempts.find((attempt) => attempt.status === 'in_progress')
  const finished = attempts.filter((attempt) => attempt.status !== 'in_progress')
  const all = (part: 'marks' | 'overall') => finished.every((attempt) => shown.get(attempt.id)?.[part])
  const result = resultOf(finished, quiz.grading_method)
  const maximum = item?.max_points ?? 0
  const late = running ? await isLate(ctx, running) : false
  // The page of the activity prints the dates of the quiz. Only their own ones are repeated here.
  const own = (mine: Date | null, usual: Date | null) => (!staff && mine && Number(mine) !== Number(usual) ? mine : null)

  return {
    staff: staff
      ? {
          problem: await problem(ctx, activity),
          // Students may check answers, but the review grid shows them nothing when they do.
          silentCheck: quiz.behaviour !== 'deferred' && !Object.entries(quiz.review?.during ?? {}).some(([part, on]) => on && part !== 'attempt'),
          attempts: await countAttempts(ctx, activity),
        }
      : null,
    canTake,
    running: running ? { id: running.id, late, until: await (late ? quizAttempt.deadline : quizAttempt.endsAt)(ctx, running) } : null,
    refusal: canTake && !running ? await refusal(ctx, activity, quiz, limits, attempts) : null,
    opensLater: !staff && isFuture(limits.opensAt) ? limits.opensAt : null,
    closed: !staff && isPast(limits.closesAt) ? limits.closesAt : null,
    overdue: canTake && attempts.length === 0 && isPast(limits.dueAt) ? limits.dueAt : null,
    limits: {
      attempts: limits.attempts,
      minutes: limits.minutes,
      password: limits.passwords.length > 0,
      opens_at: own(limits.opensAt, activity.opens_at),
      due_at: own(limits.dueAt, activity.due_at),
      closes_at: own(limits.closesAt, activity.closes_at),
    },
    method: quiz.grading_method,
    maximum,
    pass: item?.pass_points ?? null,
    decimals: { grade: quiz.decimals_grade, marks: markDecimals(quiz) },
    // The newest first.
    attempts: attempts.toReversed().map((attempt) => {
      const show = shown.get(attempt.id) as Shown
      const share = show.marks ? shareOf(attempt) : null
      return {
        id: attempt.id,
        number: attempt.number,
        status: attempt.status,
        submitted_at: attempt.submitted_at,
        late: limits.dueAt !== null && attempt.submitted_at !== null && attempt.submitted_at > limits.dueAt,
        marks: show.marks && attempt.status === 'graded' ? { earned: attempt.earned ?? 0, possible: attempt.possible ?? 0, grade: share === null ? null : share * maximum } : null,
        canReview: attempt.status !== 'in_progress' && show.attempt,
      }
    }),
    showsMarks: [...shown.values()].some((show) => show.marks),
    // Only while every attempt shows its marks, or the grade would give away the hidden one.
    grade: result !== null && all('marks') ? result * maximum : null,
    overall: all('overall') ? bandFor(bands, result) : null,
  }
}

const countAttempts = async (ctx: Context, activity: Activity): Promise<number> =>
  (
    await ctx.db
      .selectFrom('quiz_attempts')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('activity_id', '=', activity.id)
      .where(await limit(ctx, activity, 'quiz_attempts.user_id'))
      .executeTakeFirstOrThrow()
  ).count

// ---- An attempt

const timeIsUp = 'Time is up. Your saved answers were submitted.'

/** To the review if it is open to this person now, otherwise to the page of the quiz. */
async function over(ctx: Context, attempt: Attempt, message: string): Promise<Over> {
  const reads = attempt.status !== 'abandoned' && isYes(await quizAttempt.review(ctx, attempt))
  return { where: 'over', message, to: reads ? `/attempts/${attempt.id}/review` : `/activities/${attempt.activity_id}` }
}

/** The attempt while it is open, or where the student goes now. */
async function running(ctx: Context, id: number): Promise<{ attempt: Attempt; over?: undefined } | { over: Over }> {
  const before = await known(ctx, id)
  const attempt = await settle(ctx, before)
  if (attempt.status === 'in_progress') return { attempt }
  if (attempt.status === 'abandoned') return { over: await over(ctx, attempt, 'Time ran out before you submitted, so this attempt does not count.') }
  return { over: await over(ctx, attempt, before.status === 'in_progress' ? timeIsUp : 'This attempt has ended. The answers saved before then were submitted.') }
}

/** Seconds left, or the date an attempt ends when that is more than a day away. */
async function clockOf(ctx: Context, attempt: Attempt, quiz: Quiz) {
  const end = (await isLate(ctx, attempt)) ? null : await quizAttempt.endsAt(ctx, attempt)
  const left = end === null ? null : Math.floor((end.getTime() - Date.now()) / 1000)
  // Where time running out submits, it stops a little early, so the last words typed arrive in time to be saved.
  const margin = quiz.time_expiry_action === 'submit' ? 2 : -1
  const counts = left !== null && left <= countdownSeconds
  return { endsAt: counts ? null : end, secondsLeft: counts ? Math.max(0, left - margin) : null }
}

/** One page of an attempt. page: null for the one the student was on. */
export async function take(ctx: PersonContext, id: number, page: number | null) {
  const now = await running(ctx, id)
  if (now.over) return now.over
  const { attempt } = now
  if (await isLate(ctx, attempt)) return { where: 'summary' as const }
  allow(await quizAttempt.update(ctx, attempt))

  const [activity, quiz, show, answers, checked] = await Promise.all([
    activityFor(ctx, attempt),
    quizOf(ctx, attempt.activity_id),
    quizAttempt.shown(ctx, attempt),
    openAnswers(ctx, attempt.id),
    // Only for questions the student has checked, and only used where the review grid allows it.
    ctx.db.selectFrom('quiz_answers').select(['id', 'answer_key']).where('quiz_attempt_id', '=', attempt.id).where('tries', 'is not', null).execute(),
  ])
  const pages = pagesOf(answers)
  const sequential = quiz.navigation === 'sequential'
  const wanted = sequential || page === null ? attempt.current_page : page
  const here = Math.max(1, Math.min(wanted, pages.length))
  if (here !== attempt.current_page && !sequential) await ctx.db.updateTable('quiz_attempts').set({ current_page: here }).where('id', '=', attempt.id).execute()

  const keys = new Map(checked.map((row) => [row.id, row.answer_key as Key | null]))
  const panel = panelOf(answers, show)
  return {
    where: 'open' as const,
    ...(await frameOf(ctx, activity, quiz, attempt.user_id)),
    id: attempt.id,
    number: attempt.number,
    clock: await clockOf(ctx, attempt, quiz),
    submitsAtEnd: quiz.time_expiry_action === 'submit',
    sequential,
    show,
    page: here,
    pages: pages.length,
    panel,
    questions: answers.flatMap((answer, index) => (panel[index]?.page === here ? [openAnswer(answer, panel[index], keys.get(answer.id) ?? null, attempt, show)] : [])),
  }
}

/** What the browser gets of a question that is still open. The key itself never goes with it. */
export function openAnswer(answer: KeylessAnswer, item: PanelItem, key: Key | null, { behaviour }: Pick<Attempt, 'behaviour'>, show: Shown): OpenAnswer {
  const { question, response, state } = answer
  const tries = answer.tries ?? []
  const hinting = state === 'hint'
  // After "Try again".
  const again = tries.length > 0 && state === null && behaviour === 'interactive'
  const triesLeft = (key?.hints?.length ?? 0) + 1 - tries.length
  const hint = hinting ? key?.hints?.[tries.length - 1] : undefined
  const told = () => (show.specific ? feedbackFor(question, key, response) : [])

  return {
    ...item,
    question,
    response,
    stamp: stampOf(response),
    max_points: answer.max_points,
    points: tries.length > 0 && show.marks ? points({ ...answer, answer_key: key }, behaviour) : null,
    canCheck: state === null && canCheck(question, behaviour),
    triesLeft: again ? triesLeft : null,
    checked: tries.length > 0 && state === null && !again && sameResponse(tries.at(-1)?.response, response) ? { feedback: told() } : null,
    hint: hinting ? { feedback: told(), text: hint?.text?.trim() ?? '', right: hint?.count ? countRight(question, key, response) : null, triesLeft } : null,
    review: state !== null && !hinting ? reviewOf(question, key, response, show) : null,
  }
}

/** On to the next page where there is no way back. from: the page the window shows, so that two windows do not skip one. */
export async function next(ctx: PersonContext, id: number, from: number): Promise<void> {
  const attempt = await known(ctx, id)
  allow(await quizAttempt.update(ctx, attempt))
  const pages = pagesOf(await ctx.db.selectFrom('quiz_answers').select('page').distinct().where('quiz_attempt_id', '=', id).execute())
  if (from >= pages.length) return
  await ctx.db
    .updateTable('quiz_attempts')
    .set({ current_page: from + 1 })
    .where('id', '=', id)
    .where('current_page', '=', from)
    .execute()
}

/** The last look before submitting: every question with its status. */
export async function summary(ctx: PersonContext, id: number) {
  const now = await running(ctx, id)
  if (now.over) return now.over
  const { attempt } = now
  allow(await quizAttempt.submit(ctx, attempt))
  const [activity, quiz, show, answers, late] = await Promise.all([
    activityFor(ctx, attempt),
    quizOf(ctx, attempt.activity_id),
    quizAttempt.shown(ctx, attempt),
    openAnswers(ctx, attempt.id),
    isLate(ctx, attempt),
  ])
  return {
    where: 'open' as const,
    ...(await frameOf(ctx, activity, quiz, attempt.user_id)),
    id: attempt.id,
    clock: await clockOf(ctx, attempt, quiz),
    submitsAtEnd: quiz.time_expiry_action === 'submit',
    sequential: quiz.navigation === 'sequential',
    /** In the grace period: the last moment to submit. */
    lateUntil: late ? await quizAttempt.deadline(ctx, attempt) : null,
    panel: panelOf(answers, show),
  }
}

/** "Submit all and finish". */
export async function finish(ctx: PersonContext, id: number): Promise<Over> {
  const now = await running(ctx, id)
  if (now.over) return now.over
  allow(await quizAttempt.submit(ctx, now.attempt))
  return handIn(ctx, now.attempt, 'Your answers were submitted.')
}

/** The countdown of a window reached zero. open: the end has moved or answers can still be handed in, so the page loads again. */
export async function timeUp(ctx: PersonContext, id: number): Promise<Over | { where: 'open' | 'summary' }> {
  const now = await running(ctx, id)
  if (now.over) return now.over
  const { attempt } = now
  allow(await quizAttempt.submit(ctx, attempt))
  const { time_expiry_action } = await quizOf(ctx, attempt.activity_id)
  if (time_expiry_action !== 'submit') return { where: (await isLate(ctx, attempt)) ? 'summary' : 'open' }
  // The browser counts to 2 seconds before the end, so what was typed last is already saved.
  const end = await quizAttempt.endsAt(ctx, attempt)
  if (!end || end.getTime() > Date.now() + 5000) return { where: 'open' }
  return handIn(ctx, attempt, timeIsUp)
}

async function handIn(ctx: PersonContext, attempt: Attempt, message: string): Promise<Over> {
  await submit(ctx, attempt)
  return over(ctx, await findAttempt(ctx, attempt.id), message)
}

// ---- The review

/** A finished attempt, with as much of it as the review grid shows this person now. */
export async function review(ctx: PersonContext, id: number) {
  const attempt = await settle(ctx, await known(ctx, id))
  allow(await quizAttempt.review(ctx, attempt))

  const [activity, quiz, item, answers, show, bands, marks] = await Promise.all([
    activityFor(ctx, attempt),
    quizOf(ctx, attempt.activity_id),
    gradebook.findColumn(ctx, attempt.activity_id),
    answersOf(ctx, attempt.id),
    quizAttempt.shown(ctx, attempt),
    ctx.db.selectFrom('quiz_feedback_bands').select(['min_percent', 'text']).where('activity_id', '=', attempt.activity_id).orderBy('min_percent', 'desc').orderBy('id').execute(),
    quizAttempt.mark(ctx, attempt).then(isYes),
  ])
  const limits = (await limitsFor(ctx, activity, quiz, [attempt.user_id]))(attempt.user_id)
  const mine = attempt.user_id === ctx.user.id
  const canMarkIt = marks && (attempt.status === 'submitted' || attempt.status === 'graded')
  const sum = (field: 'points' | 'max_points') => answers.reduce((total, answer) => total + (answer[field] ?? 0), 0)
  const share = shareOf({ status: attempt.status, earned: sum('points'), possible: sum('max_points') })
  const { submitted_at } = attempt
  const panel = panelOf(answers, show)

  return {
    ...(await frameOf(ctx, activity, quiz, attempt.user_id)),
    id: attempt.id,
    number: attempt.number,
    status: attempt.status,
    started_at: attempt.started_at,
    submitted_at,
    student: mine ? null : (await ctx.db.selectFrom('users').select('name').where('id', '=', attempt.user_id).executeTakeFirstOrThrow()).name,
    canMark: canMarkIt,
    late: limits.dueAt !== null && submitted_at !== null && submitted_at > limits.dueAt,
    overLimit: limits.minutes !== null && submitted_at !== null && submitted_at.getTime() > attempt.started_at.getTime() + limits.minutes * 60_000,
    result:
      show.marks && share !== null
        ? { earned: sum('points'), possible: sum('max_points'), share, grade: share * (item?.max_points ?? 0), maximum: item?.max_points ?? 0, decimals: quiz.decimals_grade }
        : null,
    waits: show.marks && attempt.status === 'submitted',
    overall: show.overall ? bandFor(bands, share) : null,
    show,
    panel,
    questions: answers.map((answer, index) => ({
      ...(panel[index] as PanelItem),
      max_points: answer.max_points,
      points: show.marks ? answer.points : null,
      review: reviewOf(answer.question, answer.answer_key, answer.response, show),
      // The comment of a marker talks about the mark, so it follows the same switch.
      comment: show.marks ? answer.feedback : null,
      needsMark: canMarkIt && needsMark(answer),
    })),
  }
}
