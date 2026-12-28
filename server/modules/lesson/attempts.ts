import { type Selectable, sql } from 'kysely'
import { round } from '../../../shared/grades.ts'
import { type Given, isQuestion, isSignpost, type LessonSettings } from '../../../shared/lesson.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as availability from '../../core/availability.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import type { DB } from '../../db/client.ts'
import { findCourse, isPast } from '../../rights/facts.ts'
import { learnsIn, switchedRole } from '../../rights/index.ts'
import { mark, maxPoints } from './marking.ts'
import { anyOf, navigator } from './navigator.ts'
import { type Page, pagesOf } from './pages.ts'

/** The only writer of lesson attempts, answers and marks. Callers ask for the right first. */

export type Attempt = Selectable<DB['lesson_attempts']>
type Settings = Omit<Selectable<DB['lessons']>, 'after_correct' | 'retake_grading'> & Pick<LessonSettings, 'after_correct' | 'retake_grading'>
export type Lesson = { activity: Activity; settings: Settings; pages: Page[] }
/** A row without max_points only says that the page was seen. */
type Row = Pick<Selectable<DB['lesson_answers']>, 'id' | 'lesson_page_id' | 'is_correct' | 'points' | 'max_points'>

export async function lessonOf(ctx: Context, activity: Activity): Promise<Lesson> {
  const [settings, pages] = await Promise.all([ctx.db.selectFrom('lessons').selectAll().where('activity_id', '=', activity.id).executeTakeFirst(), pagesOf(ctx, activity.id)])
  return { activity, settings: found(settings) as Settings, pages }
}

/** Staff, and staff trying out the student role, leave no attempt behind that counts. */
export async function isPreview(ctx: Context, activity: Pick<Activity, 'course_id'>): Promise<boolean> {
  const course = found(await findCourse(ctx, activity.course_id))
  return !(await learnsIn(ctx, course)) || (await switchedRole(ctx, course)) !== null
}

const attemptsOf = (ctx: Context, { activity }: Pick<Lesson, 'activity'>, userId: number) =>
  ctx.db.selectFrom('lesson_attempts').selectAll().where('activity_id', '=', activity.id).where('user_id', '=', userId)

/** The attempts that count, the first one first. */
export const finished = (ctx: Context, lesson: Pick<Lesson, 'activity'>, userId: number): Promise<Attempt[]> =>
  attemptsOf(ctx, lesson, userId).where('is_preview', '=', false).where('finished_at', 'is not', null).orderBy('number').execute()

/** The attempt this person is in the middle of. One whose time is over is finished here. */
export async function current(ctx: PersonContext, lesson: Lesson): Promise<Attempt | null> {
  const attempt = await attemptsOf(ctx, lesson, ctx.user.id)
    .where('is_preview', '=', await isPreview(ctx, lesson.activity))
    .where('finished_at', 'is', null)
    .orderBy('number', 'desc')
    .limit(1)
    .executeTakeFirst()
  if (!attempt || !(await isOver(ctx, lesson, attempt))) return attempt ?? null
  await finish(ctx, lesson, attempt)
  return null
}

const isOver = async (ctx: Context, { activity }: Lesson, attempt: Attempt): Promise<boolean> =>
  !attempt.is_preview && (isPast(attempt.expires_at) || (await availability.state(ctx, activity, attempt.user_id)) === 'closed')

export const mayStart = async (ctx: PersonContext, lesson: Lesson): Promise<boolean> =>
  lesson.pages.length > 0 && (lesson.settings.allows_retakes || (await isPreview(ctx, lesson.activity)) || (await finished(ctx, lesson, ctx.user.id)).length === 0)

export async function start(ctx: PersonContext, lesson: Lesson): Promise<Attempt> {
  const preview = await isPreview(ctx, lesson.activity)
  const minutes = lesson.settings.time_limit_minutes
  return inTransaction(ctx, async (ctx) => {
    if (preview)
      await erase(
        ctx,
        (await attemptsOf(ctx, lesson, ctx.user.id).where('is_preview', '=', true).execute()).map((old) => old.id),
      )

    // Read before looking for an open attempt, so a second click that got in between has this number and stops us below.
    const last = await attemptsOf(ctx, lesson, ctx.user.id).orderBy('number', 'desc').limit(1).executeTakeFirst()
    const open = await current(ctx, lesson)
    if (open) return open

    const now = new Date()
    const attempt = await ctx.db
      .insertInto('lesson_attempts')
      .values({
        activity_id: lesson.activity.id,
        user_id: ctx.user.id,
        number: (last?.number ?? 0) + 1,
        lesson_page_id: navigator(lesson.pages).first()?.id ?? null,
        started_at: now,
        expires_at: minutes && !preview ? new Date(now.getTime() + minutes * 60_000) : null,
        is_preview: preview,
        created_at: now,
        updated_at: now,
      })
      .onConflict((conflict) => conflict.columns(['activity_id', 'user_id', 'number']).doNothing())
      .returningAll()
      .executeTakeFirst()
    // A second click arrived first.
    if (!attempt) return (await current(ctx, lesson)) ?? fieldErrors({ start: 'Please try again.' })
    // Nothing but signposts that lead nowhere.
    return attempt.lesson_page_id === null ? finish(ctx, lesson, attempt) : attempt
  })
}

// ---- Going through it

/** What this attempt has seen and answered, the oldest first. */
export const rowsOf = (ctx: Context, attemptId: number): Promise<Row[]> =>
  ctx.db.selectFrom('lesson_answers').select(['id', 'lesson_page_id', 'is_correct', 'points', 'max_points']).where('lesson_attempt_id', '=', attemptId).orderBy('id').execute()

const isTry = (row: Row): boolean => row.max_points !== null

/** How often this question can still be answered. Null means without limit. */
export function triesLeft({ settings }: Lesson, rows: Row[], pageId: number): number | null {
  const used = rows.filter((row) => isTry(row) && row.lesson_page_id === pageId).length
  return settings.max_tries === 0 ? null : Math.max(0, settings.max_tries - used)
}

/** The page this attempt is on. Null when the student is through, and until settle() has moved on from a deleted page. */
export const pageOf = ({ pages }: Lesson, attempt: Attempt): Page | null => (attempt.finished_at ? null : (pages.find((page) => page.id === attempt.lesson_page_id) ?? null))

const lock = async (ctx: Context, id: number): Promise<Attempt> => found(await ctx.db.selectFrom('lesson_attempts').selectAll().where('id', '=', id).forUpdate().executeTakeFirst())

type Step = { ctx: Context; attempt: Attempt; page: Page; rows: Row[] }

/** One step from this page, with the attempt locked. Null when the page was already left: an old tab, or a second click. */
async function onPage<Result>(ctx: Context, lesson: Lesson, id: number, pageId: number, act: (step: Step) => Promise<Result>): Promise<Result | null> {
  return inTransaction(ctx, async (ctx) => {
    const attempt = await lock(ctx, id)
    const page = pageOf(lesson, attempt)
    return page?.id === pageId ? act({ ctx, attempt, page, rows: await rowsOf(ctx, id) }) : null
  })
}

const isShown = (rows: Row[], pageId: number): boolean => rows.some((row) => row.lesson_page_id === pageId)
const navigatorAt = ({ pages }: Lesson, { rows, page }: Step) => navigator(pages, new Set([page.id, ...rows.map((row) => row.lesson_page_id)]))

/** Leaves a page, which counts as seen from now on. waits: stay at the end without finishing, because a question can be tried again. */
async function go(lesson: Lesson, { ctx, attempt, page, rows }: Step, to: Page | null, waits = false): Promise<void> {
  if (!isShown(rows, page.id)) {
    await ctx.db.insertInto('lesson_answers').values({ lesson_attempt_id: attempt.id, lesson_page_id: page.id, created_at: new Date(), updated_at: new Date() }).execute()
  }
  await turnTo(ctx, attempt.id, to?.id ?? null)
  if (!to && !waits) await finish(ctx, lesson, attempt)
}

const turnTo = (ctx: Context, id: number, pageId: number | null) =>
  ctx.db.updateTable('lesson_attempts').set({ lesson_page_id: pageId, updated_at: new Date() }).where('id', '=', id).execute()

/** A button on a content page. */
export const press = (ctx: Context, lesson: Lesson, id: number, pageId: number, button: string) =>
  onPage(ctx, lesson, id, pageId, async (step) => {
    const row = step.page.type === 'content' ? step.page.answers.find((one) => one.id === button) : undefined
    if (row) await go(lesson, step, navigatorAt(lesson, step).follow(step.page, row.jump))
  })

/** Go on from a question that has no tries left. */
export const skip = (ctx: Context, lesson: Lesson, id: number, pageId: number) =>
  onPage(ctx, lesson, id, pageId, async (step) => {
    if (triesLeft(lesson, step.rows, pageId) === 0) await go(lesson, step, navigatorAt(lesson, step).follow(step.page, 'next'))
  })

/** A page picked from the lesson menu. */
export async function open(ctx: Context, lesson: Lesson, attempt: Attempt, pageId: number): Promise<void> {
  const to = lesson.pages.find((page) => page.id === pageId && page.type === 'content' && page.in_menu)
  if (!to || !(await showsMenu(ctx, lesson, attempt))) missing()
  await inTransaction(ctx, async (ctx) => {
    const now = await lock(ctx, attempt.id)
    const page = pageOf(lesson, now)
    if (page) await go(lesson, { ctx, attempt: now, page, rows: await rowsOf(ctx, now.id) }, to)
  })
}

/** Back to the first page. What was answered stays, and counts as tries. */
export async function restart(ctx: Context, lesson: Lesson, attempt: Attempt): Promise<void> {
  const page = pageOf(lesson, attempt)
  if (page) await onPage(ctx, lesson, attempt.id, page.id, (step) => go(lesson, step, navigator(lesson.pages).first()))
  else await turnTo(ctx, attempt.id, navigator(lesson.pages).first()?.id ?? null)
}

export type Result = { is_correct: boolean | null; feedback: string | null; texts: string[]; retry: boolean }

/** Marks one try and moves the attempt on. Null when the page was already left. */
export const answer = (ctx: Context, lesson: Lesson, id: number, pageId: number, given: Given | null): Promise<Result | null> =>
  onPage(ctx, lesson, id, pageId, async (step) => {
    const { ctx, page, rows } = step
    const { settings } = lesson
    const left = triesLeft(lesson, rows, pageId)
    if (!isQuestion(page.type) || left === 0) return null

    const marked = mark(page, given, settings.custom_scoring)
    if (!marked) return fieldErrors({ response: page.type === 'matching' ? 'Choose an answer for every line.' : 'Answer the question first.' })

    const now = new Date()
    const { response, is_correct, points } = marked
    const row = await ctx.db
      .insertInto('lesson_answers')
      .values({
        lesson_attempt_id: id,
        lesson_page_id: pageId,
        response: JSON.stringify(response),
        is_correct,
        points,
        max_points: maxPoints(page, settings.custom_scoring),
        created_at: now,
        updated_at: now,
      })
      .returning(['id', 'lesson_page_id', 'is_correct', 'points', 'max_points'])
      .executeTakeFirstOrThrow()
    rows.push(row)

    const again = left === null || left > 1
    const next =
      is_correct && settings.after_correct !== 'normal'
        ? anotherQuestion(lesson, rows)
        : navigatorAt(lesson, step).follow(page, marked.jump === 'this' && !again ? 'next' : marked.jump)
    const retry = settings.offers_retry && is_correct === false && again
    await go(lesson, step, next, retry)
    return { is_correct, feedback: marked.feedback, texts: response.texts, retry }
  })

/** For "after a right answer": questions come at random until the set number is answered or none is left. */
function anotherQuestion({ settings, pages }: Lesson, rows: Row[]): Page | null {
  const answered = new Set(rows.filter(isTry).map((row) => row.lesson_page_id))
  if (settings.pages_to_show > 0 && answered.size >= settings.pages_to_show) return null
  const out = settings.after_correct === 'unseen' ? new Set(rows.map((row) => row.lesson_page_id)) : answered
  return anyOf(pages.filter((page) => isQuestion(page.type) && !out.has(page.id)))
}

/** Back to a question answered wrong, when the lesson offers that. */
export async function retry(ctx: Context, lesson: Lesson, id: number, pageId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const attempt = await lock(ctx, id)
    const rows = await rowsOf(ctx, id)
    const last = rows.findLast(isTry)
    const wrong = last?.lesson_page_id === pageId && last.is_correct === false && lesson.pages.some((page) => page.id === pageId)
    if (attempt.finished_at || !lesson.settings.offers_retry || !wrong || triesLeft(lesson, rows, pageId) === 0) return
    await turnTo(ctx, id, pageId)
  })
}

// ---- The end

/**
 * Finishes what cannot go on: the time is over, or the end was reached and a question was not tried again.
 * When the teacher deleted the page meanwhile, the lesson starts again. Gives the attempt as it is now.
 */
export async function settle(ctx: Context, lesson: Lesson, attempt: Attempt, atEnd = false): Promise<Attempt> {
  if (attempt.finished_at) return attempt
  if ((atEnd && attempt.lesson_page_id === null) || (await isOver(ctx, lesson, attempt))) return finish(ctx, lesson, attempt)
  if (attempt.lesson_page_id === null || pageOf(lesson, attempt)) return attempt
  // Kept, because the first page can be one picked at random.
  const first = navigator(lesson.pages).first()?.id ?? null
  await turnTo(ctx, attempt.id, first)
  return first === null ? finish(ctx, lesson, attempt) : { ...attempt, lesson_page_id: first }
}

/** Once, however often it is asked. */
async function finish(ctx: Context, lesson: Lesson, { id }: Attempt): Promise<Attempt> {
  return inTransaction(ctx, async (ctx) => {
    const attempt = await lock(ctx, id)
    if (attempt.finished_at) return attempt
    const now = new Date()
    const done = await ctx.db
      .updateTable('lesson_attempts')
      .set({ finished_at: isPast(attempt.expires_at) ? attempt.expires_at : now, percent: score(lesson, await rowsOf(ctx, id)).percent, updated_at: now })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow()
    if (!done.is_preview) {
      await completion.record(ctx, lesson.activity, done.user_id, 'submitted')
      await recordGrade(ctx, lesson, done.user_id)
    }
    return done
  })
}

/** Runs every few minutes, for students who never came back. */
export async function finishAbandoned(ctx: Context): Promise<void> {
  const now = new Date()
  const waiting = await ctx.db
    .selectFrom('lesson_attempts')
    .innerJoin('activities', 'activities.id', 'lesson_attempts.activity_id')
    .selectAll('lesson_attempts')
    .where('activities.deleted_at', 'is', null)
    .where('lesson_attempts.finished_at', 'is', null)
    .where('lesson_attempts.is_preview', '=', false)
    .where((eb) =>
      eb.or([
        eb('lesson_attempts.expires_at', '<=', now),
        eb('activities.closes_at', '<=', now),
        // At the end, but closed the page before pressing Continue.
        eb.and([eb('lesson_attempts.lesson_page_id', 'is', null), eb('lesson_attempts.updated_at', '<=', new Date(now.getTime() - 3_600_000))]),
      ]),
    )
    .orderBy('lesson_attempts.activity_id')
    .orderBy('lesson_attempts.id')
    .execute()

  for (const [activityId, attempts] of Map.groupBy(waiting, (attempt) => attempt.activity_id)) {
    const lesson = await lessonOf(ctx, await findActivity(ctx, activityId))
    const { course_id } = lesson.activity
    const rules = await availability.rulesFor(
      ctx,
      [course_id],
      attempts.map((attempt) => attempt.user_id),
    )
    for (const attempt of attempts) {
      if (attempt.lesson_page_id === null || isPast(attempt.expires_at) || rules.state(lesson.activity, attempt.user_id) === 'closed') await finish(ctx, lesson, attempt)
    }
  }
}

// ---- Scores and grades

export type Score = { earned: number; possible: number; waiting: number; percent: number | null }

/** The last try at each question counts. percent is null while a teacher still has to read an essay, and when the lesson asks nothing. */
export function score({ settings, pages }: Lesson, rows: Row[]): Score {
  const questions = new Set(pages.filter((page) => isQuestion(page.type)).map((page) => page.id))
  const last = [...new Map(rows.filter((row) => isTry(row) && questions.has(row.lesson_page_id)).map((row) => [row.lesson_page_id, row])).values()]
  const sum = (column: 'points' | 'max_points') =>
    round(
      last.reduce((total, row) => total + (row[column] ?? 0), 0),
      2,
    )
  const [earned, possible] = [sum('points'), sum('max_points')]
  const waiting = last.filter((row) => row.points === null).length
  // Too few answers: each missing one counts like an average question with nothing earned.
  const counted = last.length === 0 ? 0 : possible * Math.max(1, settings.min_questions / last.length)
  const percent = questions.size === 0 || waiting > 0 ? null : counted === 0 ? 0 : round((100 * earned) / counted, 2)
  return { earned, possible, waiting, percent }
}

/** In percent. The page someone is on is not done yet, so only the end is 100. */
export function progress({ pages }: Lesson, attempt: Attempt, rows: Row[]): number {
  if (attempt.finished_at) return 100
  const shown = pages.filter((page) => !isSignpost(page.type))
  return shown.length === 0 ? 0 : (100 * shown.filter((page) => page.id !== attempt.lesson_page_id && isShown(rows, page.id)).length) / shown.length
}

/** The menu can wait until a student has reached a mark. */
export async function showsMenu(ctx: Context, lesson: Lesson, attempt: Attempt): Promise<boolean> {
  const { shows_menu, menu_min_percent: least } = lesson.settings
  if (!shows_menu || least === 0 || attempt.is_preview) return shows_menu
  return (await finished(ctx, lesson, attempt.user_id)).some((one) => (one.percent ?? 0) >= least)
}

/** May this student see scores and comments now? The gradebook decides. */
export async function showsScore(ctx: Context, { activity, settings }: Pick<Lesson, 'activity' | 'settings'>, userId: number): Promise<boolean> {
  const item = settings.is_practice ? null : await gradebook.findColumn(ctx, activity.id)
  if (!item || item.deleted_at) return true
  const hidden = await ctx.db.selectFrom('grades').select('id').where('grade_item_id', '=', item.id).where('user_id', '=', userId).where('is_hidden', '=', true).executeTakeFirst()
  return item.is_visible && !hidden
}

export async function markEssay(
  ctx: PersonContext,
  lesson: Lesson,
  { id, lesson_attempt_id }: { id: number; lesson_attempt_id: number },
  points: number,
  feedback: string | null,
): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    // Locked first, so two people marking different essays of one attempt see each other's marks.
    const attempt = await lock(ctx, lesson_attempt_id)
    const now = new Date()
    await ctx.db
      .updateTable('lesson_answers')
      .set({ points, is_correct: points > 0, feedback: feedback?.trim() || null, marked_by: ctx.user.id, updated_at: now })
      .where('id', '=', id)
      .execute()
    await ctx.db
      .updateTable('lesson_attempts')
      .set({ percent: score(lesson, await rowsOf(ctx, attempt.id)).percent, updated_at: now })
      .where('id', '=', attempt.id)
      .execute()
    await recordGrade(ctx, lesson, attempt.user_id)
  })
}

type Graded = { activity: Activity; settings: Pick<Settings, 'is_practice' | 'retake_grading'> }

async function recordGrade(ctx: Context, { activity, settings }: Graded, userId: number): Promise<void> {
  if (settings.is_practice) return
  const scored = async () => (await finished(ctx, { activity }, userId)).flatMap((attempt) => attempt.percent ?? [])
  const item = await gradebook.itemFor(ctx, activity)
  const graded = () => ctx.db.selectFrom('grades').select('id').where('grade_item_id', '=', item.id).where('user_id', '=', userId).executeTakeFirst()
  if ((await scored()).length === 0 && !(await graded())) return

  await inTransaction(ctx, async (ctx) => {
    await gradebook.row(ctx, item.id, userId)
    // Read again with the mark locked: another attempt may have been finished meanwhile.
    const percents = await scored()
    const share = settings.retake_grading === 'highest' ? Math.max(...percents) : percents.reduce((sum, percent) => sum + percent, 0) / percents.length
    await gradebook.record(ctx, item, userId, percents.length === 0 ? null : round((share / 100) * item.max_points, 2))
  })
}

/** After the maximum or the rule for several attempts changes, or for one student after a typed mark was cleared. */
export async function rescore(ctx: Context, activity: Activity, userId?: number): Promise<void> {
  const settings = (await ctx.db.selectFrom('lessons').select(['is_practice', 'retake_grading']).where('activity_id', '=', activity.id).executeTakeFirst()) as
    | Graded['settings']
    | undefined
  if (!settings || settings.is_practice) return
  const students = userId === undefined ? await submitters(ctx, activity) : [userId]
  // shortcut: a few queries for each student, one statement for all when a lesson with thousands of students saves too slowly.
  for (const student of students) await recordGrade(ctx, { activity, settings }, student)
}

/** Who has finished it. */
export async function submitters(ctx: Context, { id }: Pick<Activity, 'id'>): Promise<number[]> {
  const rows = await ctx.db
    .selectFrom('lesson_attempts')
    .select('user_id')
    .distinct()
    .where('activity_id', '=', id)
    .where('is_preview', '=', false)
    .where('finished_at', 'is not', null)
    .orderBy('user_id')
    .execute()
  return rows.map((row) => row.user_id)
}

export async function deleteAttempt(ctx: Context, lesson: Lesson, { id, user_id: student_id, number, percent }: Attempt): Promise<void> {
  const { activity } = lesson
  await inTransaction(ctx, async (ctx) => {
    await audit(ctx, 'lesson.attempt_deleted', { subject: ['lesson_attempt', id], courseId: activity.course_id, data: { student_id, number, percent } })
    await erase(ctx, [id])
    await recordGrade(ctx, lesson, student_id)
    if (activity.completion_rule === 'submitted' && (await finished(ctx, lesson, student_id)).length === 0) await completion.forget(ctx, activity, student_id)
  })
}

async function erase(ctx: Context, ids: number[]): Promise<void> {
  if (ids.length === 0) return
  await ctx.db.deleteFrom('lesson_answers').where('lesson_attempt_id', 'in', ids).execute()
  await ctx.db.deleteFrom('lesson_attempts').where('id', 'in', ids).execute()
}

/** For "Reset course": every attempt, the previews too. Pages and settings stay. */
export async function eraseAll(ctx: Context, { id }: Pick<Activity, 'id'>): Promise<void> {
  await sql`delete from lesson_answers using lesson_attempts a where a.id = lesson_attempt_id and a.activity_id = ${id}`.execute(ctx.db)
  await ctx.db.deleteFrom('lesson_attempts').where('activity_id', '=', id).execute()
}
