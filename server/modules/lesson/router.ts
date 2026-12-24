import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { blankRows, essayMark, given, isJump, isQuestion, isSignpost, jumps, type PageForm, type PageType, pageForm, pageTypes } from '../../../shared/lesson.ts'
import { type Activity, activityTypeOf, findActivity } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing, refuse } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import * as groups from '../../core/groups.ts'
import { forget, hit, waitFor } from '../../core/limits.ts'
import { decrypt } from '../../core/secret.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, canMark, isYes, activity as rights } from '../../rights/index.ts'
import type { Attempt, Lesson } from './attempts.ts'
import * as attempts from './attempts.ts'
import { question } from './marking.ts'
import type { Page } from './pages.ts'
import * as pages from './pages.ts'
import * as reports from './reports.ts'
import { mediaOf, nextChoices } from './type.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inLesson = z.object({ activityId: id })
const inAttempt = inLesson.extend({ attemptId: id })
const onPage = inAttempt.extend({ pageId: id })
const inReport = inLesson.extend({ group: id.nullable().default(null) })
const pageNumber = z.number().int().min(1).max(100_000).default(1)

// ---- Who may do it. Every procedure goes through one of these.

/** 404 for any other kind of activity. */
async function reader(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'lesson') missing()
  allow(await rights.view(ctx, activity))
  return activity
}

const isStaff = async (ctx: PersonContext, { course_id }: Activity): Promise<boolean> => canMark(ctx, found(await findCourse(ctx, course_id)))

async function staff(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await reader(ctx, activityId)
  if (!(await isStaff(ctx, activity))) refuse()
  return activity
}

async function editor(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await reader(ctx, activityId)
  allow(await rights.update(ctx, activity))
  return activity
}

/** Work is only for learners. What the others do is a preview, and leaves nothing that counts. */
async function learner(ctx: PersonContext, activityId: number): Promise<Lesson> {
  const activity = await reader(ctx, activityId)
  if (!(await attempts.isPreview(ctx, activity))) allow(await rights.participate(ctx, activity))
  return attempts.lessonOf(ctx, activity)
}

const ownAttempt = async (ctx: PersonContext, { activityId, attemptId }: z.infer<typeof inAttempt>): Promise<Attempt> =>
  found(
    await ctx.db.selectFrom('lesson_attempts').selectAll().where('id', '=', attemptId).where('activity_id', '=', activityId).where('user_id', '=', ctx.user.id).executeTakeFirst(),
  )

/** One step in an attempt, and then what is on the screen. When its time is over it is finished instead, and the step is not taken. */
async function step<Input extends z.infer<typeof inAttempt>, Result>(ctx: PersonContext, input: Input, act: (lesson: Lesson, attempt: Attempt) => Promise<Result>) {
  const activity = await reader(ctx, input.activityId)
  const lesson = await attempts.lessonOf(ctx, activity)
  const attempt = await attempts.settle(ctx, lesson, await ownAttempt(ctx, input))
  if (attempt.finished_at) return { result: null, view: await play(ctx, lesson, attempt) }

  if (!attempt.is_preview) allow(await rights.participate(ctx, activity))
  const result = await act(lesson, attempt)
  return { result, view: await play(ctx, lesson, await ownAttempt(ctx, input)) }
}

/** What the page of the lesson shows. Which answer is right, and where each leads, stays here. */
async function play(ctx: PersonContext, lesson: Lesson, attempt: Attempt) {
  const { activity, settings } = lesson
  const page = attempts.pageOf(lesson, attempt)
  const [rows, released, media] = await Promise.all([attempts.rowsOf(ctx, attempt.id), attempts.showsScore(ctx, lesson, ctx.user.id), mediaOf(ctx, activity.id)])
  const done = attempt.finished_at !== null
  const next = done && settings.next_activity_id !== null ? await nextOf(ctx, activity, settings.next_activity_id) : null
  const left = attempt.expires_at && !done ? Math.max(0, Math.ceil((attempt.expires_at.getTime() - Date.now()) / 1000)) : null

  return {
    attemptId: attempt.id,
    preview: attempt.is_preview,
    finished: done,
    outOfTime: done && attempt.expires_at !== null && (attempt.finished_at as Date) >= attempt.expires_at,
    secondsLeft: left,
    page: page && {
      id: page.id,
      type: page.type,
      title: page.title,
      body: page.body,
      ...question(page, attempt.id),
      noTries: isQuestion(page.type) && attempts.triesLeft(lesson, rows, page.id) === 0,
    },
    menu:
      !done && (await attempts.showsMenu(ctx, lesson, attempt)) ? lesson.pages.filter((one) => one.type === 'content' && one.in_menu).map(({ id, title }) => ({ id, title })) : [],
    saysRight: settings.default_feedback,
    progress: settings.shows_progress ? attempts.progress(lesson, attempt, rows) : null,
    /** Null while the marks are hidden, or while the lesson does not tell them on the way. */
    score: released && (settings.shows_score || done) ? attempts.score(lesson, rows) : null,
    media: media && files.view(media),
    next,
    mayLookBack: done && settings.allows_review && !attempt.is_preview,
    mayStartAgain: attempt.is_preview || (done && settings.allows_retakes && isYes(await rights.participate(ctx, activity))),
    needsPassword: settings.password !== null && !attempt.is_preview,
  }
}

async function nextOf(ctx: PersonContext, { course_id }: Activity, nextId: number) {
  const next = await ctx.db.selectFrom('activities').selectAll().where('id', '=', nextId).where('course_id', '=', course_id).where('deleted_at', 'is', null).executeTakeFirst()
  return next && isYes(await rights.view(ctx, next)) ? { id: next.id, title: next.title } : null
}

/** At most five wrong ones in a minute, for each person and lesson. */
function checkPassword(ctx: PersonContext, { activity, settings }: Lesson, typed: string): void {
  const key = `lesson-password|${activity.id}|${ctx.user.id}`
  if (waitFor(key, 5) > 0) fieldErrors({ password: 'Too many tries. Wait a minute and try again.' })
  const [right, tried] = [Buffer.from(decrypt(settings.password as string)), Buffer.from(typed)]
  if (right.length !== tried.length || !timingSafeEqual(right, tried)) {
    hit(key, 60)
    fieldErrors({ password: 'That password is not right.' })
  }
  forget(key)
}

/** For the lists "Leads to". */
const jumpChoices = (all: Page[]) => all.map(({ id, title }) => ({ value: String(id), label: title }))

export const lessonRouter = router({
  /** The top of every page of a lesson: where it stands, and the pages for staff. */
  header: person.input(inLesson).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const [course, section, mayEdit, marks, essays] = await Promise.all([
      ctx.db.selectFrom('courses').select(['id', 'code']).where('id', '=', activity.course_id).executeTakeFirstOrThrow(),
      ctx.db
        .selectFrom('sections')
        .leftJoin('activities as parent', 'parent.id', 'sections.parent_activity_id')
        .leftJoin('sections as around', 'around.id', 'parent.section_id')
        .select((eb) => [eb.fn.coalesce('around.id', 'sections.id').as('id'), eb.fn.coalesce('around.title', 'sections.title').as('title')])
        .where('sections.id', '=', activity.section_id)
        .executeTakeFirstOrThrow(),
      rights.update(ctx, activity),
      isStaff(ctx, activity),
      ctx.db.selectFrom('lesson_pages').select('id').where('activity_id', '=', activity.id).where('type', '=', 'essay').where('deleted_at', 'is', null).limit(1).executeTakeFirst(),
    ])
    const { label, icon, category } = activityTypeOf(activity)
    const at = `/activities/${activity.id}`
    const links = [
      { label, url: at },
      ...(isYes(mayEdit)
        ? [
            { label: 'Settings', url: `${at}/edit` },
            { label: 'Edit pages', url: `${at}/lesson/pages` },
          ]
        : []),
      { label: 'Reports', url: `${at}/lesson/reports`, also: [`${at}/lesson/attempts`] },
      ...(essays ? [{ label: 'Mark essays', url: `${at}/lesson/essays` }] : []),
    ]
    return { title: activity.title, icon, category, course, section, links: marks ? links : [] }
  }),

  // ---- Taking the lesson

  /** What stands on the page of the activity. */
  home: person.input(inLesson).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const lesson = await attempts.lessonOf(ctx, activity)
    const [marks, preview] = await Promise.all([isStaff(ctx, activity), attempts.isPreview(ctx, activity)])
    const current = marks ? null : await attempts.current(ctx, lesson)
    const mine = marks ? [] : await attempts.finished(ctx, lesson, ctx.user.id)
    const released = await attempts.showsScore(ctx, lesson, ctx.user.id)
    const { settings } = lesson
    return {
      preview,
      pages: lesson.pages.length,
      minutes: settings.time_limit_minutes,
      inProgress: current !== null,
      mayStart: !current && (await attempts.mayStart(ctx, lesson)) && (preview || isYes(await rights.participate(ctx, activity))),
      needsPassword: settings.password !== null && !preview,
      takenOnce: mine.length > 0 && !settings.allows_retakes,
      mayLookBack: settings.allows_review,
      released,
      attempts: mine.map(({ id, finished_at, percent }) => ({ id, finished_at, percent: released ? percent : null })),
      mayEdit: isYes(await rights.update(ctx, activity)),
      staff: marks && {
        finished: (await reports.summary(ctx, activity, null)).count,
        waiting: (
          await (
            await reports.essays(ctx, activity)
          )
            .select((eb) => eb.fn.countAll<number>().as('count'))
            .where('lesson_answers.points', 'is', null)
            .executeTakeFirstOrThrow()
        ).count,
      },
    }
  }),

  /** A new attempt, or the open one. */
  start: person.input(inLesson.extend({ password: z.string().max(100).default('') })).mutation(async ({ ctx, input }) => {
    const lesson = await learner(ctx, input.activityId)
    const open = await attempts.current(ctx, lesson)
    if (open) return { attemptId: open.id }
    if (!(await attempts.mayStart(ctx, lesson))) refuse()
    if (lesson.settings.password !== null && !(await attempts.isPreview(ctx, lesson.activity))) checkPassword(ctx, lesson, input.password)
    return { attemptId: (await attempts.start(ctx, lesson)).id }
  }),

  /** Back to the first page of the open attempt. */
  restart: person.input(inLesson).mutation(async ({ ctx, input }) => {
    const lesson = await learner(ctx, input.activityId)
    const open = await attempts.current(ctx, lesson)
    if (open) await attempts.restart(ctx, lesson, open)
  }),

  /** What the open attempt shows, or null: then there is nothing to go on with. Every step below gives the same. */
  current: person.input(inLesson).query(async ({ ctx, input }) => {
    const lesson = await attempts.lessonOf(ctx, await reader(ctx, input.activityId))
    const open = await attempts.current(ctx, lesson)
    return open && play(ctx, lesson, await attempts.settle(ctx, lesson, open, true))
  }),

  press: person
    .input(onPage.extend({ button: z.string().max(20) }))
    .mutation(({ ctx, input }) => step(ctx, input, (lesson) => attempts.press(ctx, lesson, input.attemptId, input.pageId, input.button))),

  answer: person.input(onPage.extend({ given: given.nullable() })).mutation(({ ctx, input }) =>
    step(ctx, input, async (lesson) => {
      const result = await attempts.answer(ctx, lesson, input.attemptId, input.pageId, input.given)
      if (!result || lesson.settings.default_feedback) return result
      // Nothing to tell: straight on. Else the data must not say what the page does not.
      return result.feedback || result.retry ? { ...result, is_correct: null } : null
    }),
  ),

  skip: person.input(onPage).mutation(({ ctx, input }) => step(ctx, input, (lesson) => attempts.skip(ctx, lesson, input.attemptId, input.pageId))),
  retry: person.input(onPage).mutation(({ ctx, input }) => step(ctx, input, (lesson) => attempts.retry(ctx, lesson, input.attemptId, input.pageId))),
  /** A page from the menu. */
  open: person.input(onPage).mutation(({ ctx, input }) => step(ctx, input, (lesson, attempt) => attempts.open(ctx, lesson, attempt, input.pageId))),
  /** The student read the last answer, or the clock reached zero. */
  end: person.input(inAttempt).mutation(({ ctx, input }) => step(ctx, input, (lesson, attempt) => attempts.settle(ctx, lesson, attempt, true).then(() => null))),

  /** What one person answered: for staff, and for the student when the lesson allows looking back. */
  attempt: person.input(inAttempt).query(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    const attempt = found(
      await ctx.db
        .selectFrom('lesson_attempts')
        .innerJoin('users', 'users.id', 'lesson_attempts.user_id')
        .selectAll('lesson_attempts')
        .select('users.name')
        .where('lesson_attempts.id', '=', input.attemptId)
        .where('activity_id', '=', activity.id)
        .where('is_preview', '=', false)
        .executeTakeFirst(),
    )
    const marks = await isStaff(ctx, activity)
    const settings = found(await ctx.db.selectFrom('lessons').selectAll().where('activity_id', '=', activity.id).executeTakeFirst()) as Lesson['settings']
    if (marks ? !(await groups.reaches(ctx, activity, attempt.user_id)) : attempt.user_id !== ctx.user.id) missing()
    if (!marks && !(settings.allows_review && attempt.finished_at)) refuse()

    const released = marks || (await attempts.showsScore(ctx, { activity, settings }, attempt.user_id))
    const { number, started_at, finished_at, percent } = attempt
    return {
      number,
      name: marks ? attempt.name : null,
      started_at,
      finished_at,
      released,
      percent: released ? percent : null,
      questions: (await reports.tries(ctx, attempt.id)).map(({ page, rows }) => ({
        id: page.id,
        title: page.title,
        body: page.body,
        tries: rows.map((row) => ({
          id: row.id,
          texts: reports.textsOf(row),
          waiting: row.points === null,
          is_correct: released && page.type !== 'essay' ? row.is_correct : null,
          points: released ? row.points : null,
          max_points: released ? row.max_points : null,
          comment: released ? row.feedback : null,
        })),
      })),
    }
  }),

  // ---- For staff

  attempts: person.input(inReport.extend({ page: pageNumber })).query(async ({ ctx, input }) => {
    const activity = await staff(ctx, input.activityId)
    return {
      groups: (await groups.choices(ctx, activity)).map(({ id, name }) => ({ id, name })),
      summary: await reports.summary(ctx, activity, input.group),
      mayDelete: isYes(await rights.update(ctx, activity)),
      perPage: reports.perPage.students,
      ...(await reports.students(ctx, activity, input.group, input.page)),
    }
  }),

  questions: person.input(inReport).query(async ({ ctx, input }) => {
    const activity = await staff(ctx, input.activityId)
    return {
      groups: (await groups.choices(ctx, activity)).map(({ id, name }) => ({ id, name })),
      summary: await reports.summary(ctx, activity, input.group),
      questions: await reports.questions(ctx, activity, input.group),
    }
  }),

  deleteAttempt: person.input(inAttempt).mutation(async ({ ctx, input }) => {
    const activity = await editor(ctx, input.activityId)
    const attempt = await ctx.db
      .selectFrom('lesson_attempts')
      .selectAll()
      .where('id', '=', input.attemptId)
      .where(await reports.readable(ctx, activity))
      .executeTakeFirst()
    await attempts.deleteAttempt(ctx, await attempts.lessonOf(ctx, activity), found(attempt))
  }),

  /** Those without a mark come first. marking: the one whose form is open, which stays even when somebody else marks it meanwhile. */
  essays: person.input(inLesson.extend({ all: z.boolean().default(false), page: pageNumber, marking: id.nullable().default(null) })).query(async ({ ctx, input }) => {
    let list = await reports.essays(ctx, await staff(ctx, input.activityId))
    if (!input.all) list = list.where((eb) => eb.or([eb('lesson_answers.points', 'is', null), eb('lesson_answers.id', '=', input.marking ?? 0)]))
    const [{ total }, rows] = await Promise.all([
      list.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
      list
        .select(['lesson_answers.id', 'lesson_answers.response', 'lesson_answers.points', 'lesson_answers.max_points', 'lesson_answers.feedback', 'lesson_answers.created_at'])
        .select(['users.id as user_id', 'users.name', 'lesson_pages.title'])
        .orderBy((eb) => eb('lesson_answers.points', 'is not', null))
        .orderBy('lesson_answers.id')
        .limit(reports.perPage.essays)
        .offset((input.page - 1) * reports.perPage.essays)
        .execute(),
    ])
    return {
      total,
      perPage: reports.perPage.essays,
      essays: rows.map(({ response, user_id, ...essay }) => ({ ...essay, text: reports.textsOf({ response })[0] ?? '', own: user_id === ctx.user.id })),
    }
  }),

  markEssay: person.input(inLesson.extend({ answerId: id, ...essayMark.shape })).mutation(async ({ ctx, input }) => {
    const activity = await staff(ctx, input.activityId)
    const essay = found(
      await (await reports.essays(ctx, activity))
        .select(['lesson_answers.id', 'lesson_answers.lesson_attempt_id', 'lesson_answers.max_points', 'lesson_attempts.user_id'])
        .where('lesson_answers.id', '=', input.answerId)
        .executeTakeFirst(),
    )
    if (essay.user_id === ctx.user.id) refuse('You cannot mark your own work.')
    if (input.points > (essay.max_points ?? 0)) fieldErrors({ points: `Use at most ${essay.max_points}.` })
    await attempts.markEssay(ctx, await attempts.lessonOf(ctx, activity), essay, input.points, input.feedback)
  }),

  // ---- For teachers

  /** What the settings form cannot know: the lists, and the file that is there. */
  settingsForm: person.input(z.object({ courseId: id, activityId: id.nullable() })).query(async ({ ctx, input }) => {
    const course = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', input.courseId).where('deleted_at', 'is', null).executeTakeFirst())
    if (input.activityId === null) allow(await rights.create(ctx, course))
    else if ((await editor(ctx, input.activityId)).course_id !== course.id) missing()
    return {
      activities: (await nextChoices(ctx, course.id, input.activityId)).map(({ id, title }) => ({ value: id, label: title })),
      media: input.activityId === null ? null : ((await mediaOf(ctx, input.activityId))?.name ?? null),
      maxMb: await limitMb(ctx, course),
    }
  }),

  pages: person.input(inLesson).query(async ({ ctx, input }) => {
    const activity = await editor(ctx, input.activityId)
    const all = await pages.pagesOf(ctx, activity.id)
    const attempted = await ctx.db.selectFrom('lesson_attempts').select('id').where('activity_id', '=', activity.id).where('is_preview', '=', false).limit(1).executeTakeFirst()
    const names = new Map<string, string>([...Object.entries(jumps), ...all.map((page) => [String(page.id), page.title] as const)])
    return {
      attempted: attempted !== undefined,
      pages: all.map(({ id, type, title, body, answers }) => ({
        id,
        type,
        title,
        body,
        answers: answers.map(({ id, text, match, points, jump }) => ({ id, text, match, points, leadsTo: names.get(jump) ?? jumps.next })),
      })),
    }
  }),

  /** The empty form of a new page. */
  newPage: person.input(inLesson.extend({ type: z.string().max(20), after: id.nullable() })).query(async ({ ctx, input }) => {
    const all = await pages.pagesOf(ctx, (await editor(ctx, input.activityId)).id)
    const type = Object.hasOwn(pageTypes, input.type) ? (input.type as PageType) : missing()
    const above = input.after === null ? [] : all.slice(0, all.indexOf(pages.pageIn(all, input.after)) + 1)
    const page: PageForm = {
      type,
      title: isSignpost(type) ? pageTypes[type] : '',
      body: '',
      in_menu: true,
      allows_several: false,
      answers: blankRows(type, above.findLast((one) => one.type === 'content')?.id),
    }
    return { page, pages: jumpChoices(all) }
  }),

  page: person.input(inLesson.extend({ pageId: id })).query(async ({ ctx, input }) => {
    const all = await pages.pagesOf(ctx, (await editor(ctx, input.activityId)).id)
    const { type, title, body, in_menu, allows_several, answers } = pages.pageIn(all, input.pageId)
    // A jump to a page that was deleted leads to the next one, so that is what the form says.
    const known = (jump: string) => isJump(jump) || all.some((one) => String(one.id) === jump)
    const page: PageForm = { type, title, body, in_menu, allows_several, answers: answers.map((row) => (known(row.jump) ? row : { ...row, jump: 'next' })) }
    return { page, pages: jumpChoices(all) }
  }),

  addPage: person
    .input(inLesson.extend({ after: id.nullable(), page: pageForm }))
    .mutation(async ({ ctx, input }) => pages.addPage(ctx, (await editor(ctx, input.activityId)).id, input.after, input.page)),

  changePage: person.input(inLesson.extend({ pageId: id, page: pageForm })).mutation(async ({ ctx, input }) => {
    await pages.changePage(ctx, (await editor(ctx, input.activityId)).id, input.pageId, input.page)
    return input.pageId
  }),

  movePage: person
    .input(inLesson.extend({ pageId: id, by: z.union([z.literal(-1), z.literal(1)]) }))
    .mutation(async ({ ctx, input }) => pages.movePage(ctx, (await editor(ctx, input.activityId)).id, input.pageId, input.by)),

  copyPage: person.input(inLesson.extend({ pageId: id })).mutation(async ({ ctx, input }) => {
    const all = await pages.pagesOf(ctx, (await editor(ctx, input.activityId)).id)
    return pages.copyPage(ctx, pages.pageIn(all, input.pageId))
  }),

  deletePage: person.input(inLesson.extend({ pageId: id })).mutation(async ({ ctx, input }) => {
    const all = await pages.pagesOf(ctx, (await editor(ctx, input.activityId)).id)
    await pages.deletePage(ctx, pages.pageIn(all, input.pageId).id)
  }),
})

/** For the download, which is no part of the API. */
export { staff }
