import { z } from 'zod'
import { uploads } from '../../../shared/files.ts'
import { responseInput } from '../../../shared/questions.ts'
import { attemptFilter, listSizes, manualSizes, markInput, overrideInput } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { found, missing, refuse } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, course, isYes, quizAttempt, activity as rights } from '../../rights/index.ts'
import { cleanResponse } from '../questions/engine.ts'
import * as answers from './answers.ts'
import * as attempts from './attempts.ts'
import { addFiles, removeFile } from './essay-files.ts'
import { markAnswers } from './grading.ts'
import * as manual from './manual.ts'
import { deleteOverride, overrides, saveOverride } from './overrides.ts'
import * as preview from './preview.ts'
import { regrade } from './regrade.ts'
import * as reports from './reports.ts'
import { type Attempt, findAttempt } from './rows.ts'
import { statistics } from './statistics.ts'
import * as taking from './taking.ts'

const id = z.number().int().positive()
const ids = z.array(id).min(1).max(1000)
const page = z.number().int().min(1).max(1_000_000)
const place = z.number().int().min(1).max(10_000)
const inQuiz = z.object({ activityId: id })
const inAttempt = z.object({ id })
const onAnswer = inAttempt.extend({ answerId: id })
const stamp = z.string().max(16)
const kind = z.enum(['user', 'group'])
const group = id.nullable().default(null)
const sizeOf = (sizes: number[], usual: number) =>
  z
    .number()
    .refine((size) => sizes.includes(size))
    .catch(usual)
const listed = attemptFilter.extend({ activityId: id, size: sizeOf(listSizes, 30), page: page.default(1) })

// ---- Who may do it. Every procedure goes through one of these.

/** 404 for any other kind of activity. */
async function reader(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await ctx.db.selectFrom('activities').selectAll().where('id', '=', activityId).where('deleted_at', 'is', null).executeTakeFirst()
  if (activity?.type !== 'quiz') return missing()
  allow(await rights.view(ctx, activity))
  return activity
}

/** Teachers, assistants and managers: the results and the preview. */
export async function staff(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await reader(ctx, activityId)
  allow(await course.viewReports(ctx, found(await findCourse(ctx, activity.course_id))))
  return activity
}

async function editor(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await reader(ctx, activityId)
  allow(await rights.update(ctx, activity))
  return activity
}

/** The student whose open attempt this is. When its time is over the page is told so by the change itself. */
async function own(ctx: PersonContext, attemptId: number): Promise<Attempt> {
  const attempt = await findAttempt(ctx, attemptId)
  allow(await quizAttempt.view(ctx, attempt))
  if (attempt.user_id !== ctx.user.id) refuse()
  // The page then loads again, and hears there how the attempt ended.
  if (!isYes(await quizAttempt.update(ctx, attempt))) refuse(answers.ended)
  return attempt
}

export const quizzesRouter = router({
  // ---- Taking a quiz

  home: person.input(inQuiz).query(async ({ ctx, input }) => taking.home(ctx, await reader(ctx, input.activityId))),

  start: person.input(inQuiz.extend({ password: z.string().max(200).default('') })).mutation(async ({ ctx, input }) => {
    const activity = await reader(ctx, input.activityId)
    allow(await rights.attempt(ctx, activity))
    return { attemptId: (await attempts.start(ctx, activity, input.password)).id }
  }),

  /** page: null for the one the student was on. */
  attempt: person.input(inAttempt.extend({ page: page.nullable() })).query(({ ctx, input }) => taking.take(ctx, input.id, input.page)),
  next: person.input(inAttempt.extend({ from: page })).mutation(({ ctx, input }) => taking.next(ctx, input.id, input.from)),
  summary: person.input(inAttempt).query(({ ctx, input }) => taking.summary(ctx, input.id)),
  submit: person.input(inAttempt).mutation(({ ctx, input }) => taking.finish(ctx, input.id)),
  timeUp: person.input(inAttempt).mutation(({ ctx, input }) => taking.timeUp(ctx, input.id)),
  review: person.input(inAttempt).query(({ ctx, input }) => taking.review(ctx, input.id)),

  /** Gives the stamp of what is saved now. */
  save: person.input(onAnswer.extend({ response: responseInput.nullable(), stamp })).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    return { stamp: await answers.save(ctx, input.id, input.answerId, (question) => answers.orMistake(input.answerId, () => cleanResponse(question, input.response)), input.stamp) }
  }),
  check: person.input(onAnswer.extend({ stamp })).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    await answers.check(ctx, input.id, input.answerId, input.stamp)
  }),
  tryAgain: person.input(onAnswer).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    await answers.tryAgain(ctx, input.id, input.answerId)
  }),
  flag: person.input(onAnswer.extend({ flagged: z.boolean() })).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    await answers.flag(ctx, input.id, input.answerId, input.flagged)
  }),
  addFiles: person.input(onAnswer.extend({ uploads: uploads(50).min(1) })).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    await addFiles(ctx, input.id, input.answerId, input.uploads)
  }),
  removeFile: person.input(onAnswer.extend({ fileId: id })).mutation(async ({ ctx, input }) => {
    await own(ctx, input.id)
    await removeFile(ctx, input.id, input.answerId, input.fileId)
  }),

  // ---- The preview of staff

  previewStart: person.input(inQuiz).mutation(async ({ ctx, input }) => preview.start(ctx, await staff(ctx, input.activityId))),
  previewFill: person.input(inQuiz.extend({ key: z.string().max(20) })).mutation(async ({ ctx, input }) => preview.fillIn(ctx, await staff(ctx, input.activityId), input.key)),
  previewFinish: person
    .input(inQuiz.extend({ key: z.string().max(20), responses: z.record(z.string(), responseInput.nullable()) }))
    .mutation(async ({ ctx, input }) => preview.finish(ctx, await staff(ctx, input.activityId), input.key, input.responses)),

  // ---- Marking

  /** The mark and the comment of one answer, from the review of an attempt. was: what stood there when somebody started to type. */
  mark: person.input(onAnswer.extend({ ...markInput.shape, was: markInput.nullable().default(null) })).mutation(async ({ ctx, input }) => {
    const attempt = await findAttempt(ctx, input.id)
    allow(await quizAttempt.view(ctx, attempt))
    allow(await quizAttempt.mark(ctx, attempt))
    await markAnswers(ctx, attempt, [{ id: input.answerId, points: input.points, comment: input.comment, was: input.was }])
  }),

  // ---- Results

  /** What the top of the pages under Results and of the overrides shows. */
  frame: person.input(inQuiz).query(async ({ ctx, input }) => reports.frame(ctx, await staff(ctx, input.activityId))),

  grades: person.input(listed).query(async ({ ctx, input: { activityId, size, page, ...filter } }) => reports.grades(ctx, await staff(ctx, activityId), filter, size, page)),
  responses: person
    .input(listed.extend({ parts: z.array(z.enum(['text', 'response', 'right'])).max(3) }))
    .query(async ({ ctx, input: { activityId, size, page, parts, ...filter } }) => reports.responses(ctx, await staff(ctx, activityId), filter, parts, size, page)),
  statistics: person
    .input(inQuiz.extend({ group, from: z.enum(['highest', 'all', 'first', 'last']) }))
    .query(async ({ ctx, input }) => statistics(ctx, await staff(ctx, input.activityId), input.group, input.from)),

  /** attempts: null for all of the group. save: false only says what would change. */
  regrade: person.input(inQuiz.extend({ attempts: ids.nullable(), group, save: z.boolean() })).mutation(async ({ ctx, input }) => {
    const activity = await editor(ctx, input.activityId)
    return regrade(ctx, activity, await reports.reachable(ctx, activity, input.group), input.attempts, input.save)
  }),
  deleteAttempts: person
    .input(inQuiz.extend({ attempts: ids }))
    .mutation(async ({ ctx, input }) => reports.deleteAttempts(ctx, await editor(ctx, input.activityId), input.attempts)),

  manual: person.input(inQuiz.extend({ group })).query(async ({ ctx, input }) => manual.overview(ctx, await staff(ctx, input.activityId), input.group)),
  manualQuestion: person
    .input(inQuiz.extend({ group, slot: place, which: z.enum(['waiting', 'marked', 'all']), size: sizeOf(manualSizes, 20), page }))
    .query(async ({ ctx, input }) => manual.question(ctx, await staff(ctx, input.activityId), input.group, input.slot, input.which, input.size, input.page)),
  manualSave: person
    .input(inQuiz.extend({ marks: z.array(markInput.extend({ id, was: markInput.nullable() })).max(Math.max(...manualSizes)) }))
    .mutation(async ({ ctx, input }) => manual.save(ctx, await staff(ctx, input.activityId), input.marks)),

  // ---- Overrides

  overrides: person.input(inQuiz.extend({ kind })).query(async ({ ctx, input }) => overrides(ctx, await editor(ctx, input.activityId), input.kind)),
  /** id: null adds one. */
  saveOverride: person
    .input(overrideInput.extend({ activityId: id, kind, id: id.nullable() }))
    .mutation(async ({ ctx, input: { activityId, kind, id, ...typed } }) => saveOverride(ctx, await editor(ctx, activityId), kind, id, typed)),
  deleteOverride: person.input(inQuiz.extend({ id })).mutation(async ({ ctx, input }) => deleteOverride(ctx, await editor(ctx, input.activityId), input.id)),
})
