import { z } from 'zod'
import { completionForm, copyForm, courseForm, importForm, joinForm, reportOrders, resetForm, resetRun, visitForm } from '../../../shared/courses.ts'
import { completeSelf } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, isYes, course as rights } from '../../rights/index.ts'
import { readCatalogue } from './catalogue.ts'
import { readMine, readReport, readSettings, readStatus, saveSettings } from './completion.ts'
import { listCopies, readCopyForm, startCopy } from './copies.ts'
import { closeSelfEnrolment, openSelfEnrolment, removeCourse, restoreCourse } from './courses.ts'
import { listSources, readImport, readSource, startImport } from './imports.ts'
import { join, readJoin, visit } from './join.ts'
import { checkReset, readReset, runReset } from './reset.ts'
import { addCourse, newCourseForm, readForm, removeCover, saveForm } from './settings.ts'

const id = z.number().int().positive()
const ofCourse = z.object({ courseId: id })
const page = z.number().int().min(1).max(100_000)
const search = z.string().max(200)

/** Deleted ones, too: every right below says that they are not there, except the one to bring them back. */
const courseWith = async (ctx: PersonContext, courseId: number) => found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).executeTakeFirst())

/** The course, when this person may do it there. */
async function courseFor(
  ctx: PersonContext,
  courseId: number,
  right: 'view' | 'update' | 'delete' | 'restore' | 'copy' | 'seeInCatalogue' | 'viewReports' | 'viewOwnCompletion' | 'completeSelf',
) {
  const course = await courseWith(ctx, courseId)
  allow(await rights[right](ctx, course))
  return course
}

export const coursesRouter = router({
  // ---- The catalogue

  list: person
    .input(z.object({ search, category: id.nullable(), status: z.enum(['', 'published', 'draft', 'deleted']), page }))
    // What each person finds is in the query itself.
    .query(({ ctx, input }) => readCatalogue(ctx, input)),

  delete: person.input(ofCourse).mutation(async ({ ctx, input }) => removeCourse(ctx, await courseFor(ctx, input.courseId, 'delete'))),
  restore: person.input(ofCourse).mutation(async ({ ctx, input }) => restoreCourse(ctx, await courseFor(ctx, input.courseId, 'restore'))),

  // ---- The settings of a course

  newForm: person.input(z.object({ category: id.nullable() })).query(async ({ ctx, input }) => {
    allow(await rights.create(ctx))
    return newCourseForm(ctx, input.category)
  }),
  create: person.input(courseForm).mutation(async ({ ctx, input }) => {
    allow(await rights.create(ctx))
    const { id } = await addCourse(ctx, input)
    return { id }
  }),
  form: person.input(ofCourse).query(async ({ ctx, input }) => readForm(ctx, await courseFor(ctx, input.courseId, 'update'))),
  save: person.input(courseForm.and(ofCourse)).mutation(async ({ ctx, input: { courseId, ...form } }) => saveForm(ctx, await courseFor(ctx, courseId, 'update'), form)),
  removeCover: person.input(ofCourse).mutation(async ({ ctx, input }) => removeCover(ctx, await courseFor(ctx, input.courseId, 'update'))),
  openJoining: person.input(ofCourse).mutation(async ({ ctx, input }) => openSelfEnrolment(ctx, (await courseFor(ctx, input.courseId, 'update')).id)),
  closeJoining: person.input(ofCourse).mutation(async ({ ctx, input }) => {
    await closeSelfEnrolment(ctx, (await courseFor(ctx, input.courseId, 'update')).id)
  }),

  // ---- Coming in

  joining: person.input(ofCourse).query(async ({ ctx, input }) => readJoin(ctx, await courseFor(ctx, input.courseId, 'seeInCatalogue'))),
  join: person.input(joinForm.and(ofCourse)).mutation(async ({ ctx, input }) => join(ctx, await courseFor(ctx, input.courseId, 'seeInCatalogue'), input.key)),
  visit: person.input(visitForm.and(ofCourse)).mutation(async ({ ctx, input }) => visit(ctx, await courseFor(ctx, input.courseId, 'seeInCatalogue'), input.password)),

  // ---- Completion

  completion: person.input(ofCourse).query(async ({ ctx, input }) => readSettings(ctx, await courseFor(ctx, input.courseId, 'update'))),
  saveCompletion: person
    .input(completionForm.and(ofCourse))
    .mutation(async ({ ctx, input: { courseId, ...form } }) => saveSettings(ctx, await courseFor(ctx, courseId, 'update'), form)),
  myCompletion: person.input(ofCourse).query(async ({ ctx, input }) => readMine(ctx, await courseFor(ctx, input.courseId, 'viewOwnCompletion'))),
  /** For the top of the course page. Null for somebody who has nothing to finish here. */
  status: person.input(ofCourse).query(async ({ ctx, input }) => {
    const course = await courseFor(ctx, input.courseId, 'view')
    return isYes(await rights.viewOwnCompletion(ctx, course)) ? readStatus(ctx, course) : null
  }),
  complete: person.input(ofCourse).mutation(async ({ ctx, input }) => {
    await completeSelf(ctx, (await courseFor(ctx, input.courseId, 'completeSelf')).id, ctx.user.id)
  }),
  completionReport: person
    .input(z.object({ courseId: id, search, order: z.enum(Object.keys(reportOrders) as [keyof typeof reportOrders]), page }))
    .query(async ({ ctx, input }) => readReport(ctx, await courseFor(ctx, input.courseId, 'viewReports'), input)),

  // ---- Copying and importing

  copyForm: person.input(ofCourse).query(async ({ ctx, input }) => readCopyForm(ctx, await courseFor(ctx, input.courseId, 'copy'))),
  copies: person.input(ofCourse).query(async ({ ctx, input }) => listCopies(ctx, await courseFor(ctx, input.courseId, 'copy'))),
  copy: person.input(copyForm.and(ofCourse)).mutation(async ({ ctx, input: { courseId, ...form } }) => startCopy(ctx, await courseFor(ctx, courseId, 'copy'), form)),

  importSources: person.input(z.object({ courseId: id, search })).query(async ({ ctx, input }) => listSources(ctx, await courseFor(ctx, input.courseId, 'update'), input.search)),
  importSource: person
    .input(z.object({ courseId: id, sourceId: id }))
    .query(async ({ ctx, input }) => readSource(ctx, await courseFor(ctx, input.courseId, 'update'), input.sourceId)),
  import: person.input(importForm.and(ofCourse)).mutation(async ({ ctx, input: { courseId, ...form } }) => startImport(ctx, await courseFor(ctx, courseId, 'update'), form)),
  importResult: person
    .input(z.object({ courseId: id, importId: id }))
    .query(async ({ ctx, input }) => readImport(ctx, await courseFor(ctx, input.courseId, 'update'), input.importId)),

  // ---- Resetting

  resetForm: person.input(ofCourse).query(async ({ ctx, input }) => readReset(ctx, await courseFor(ctx, input.courseId, 'update'))),
  checkReset: person.input(resetForm.and(ofCourse)).mutation(async ({ ctx, input: { courseId, ...form } }) => checkReset(ctx, await courseFor(ctx, courseId, 'update'), form)),
  reset: person.input(resetRun.and(ofCourse)).mutation(async ({ ctx, input }) => runReset(ctx, await courseFor(ctx, input.courseId, 'update'), input.choices, input.confirmation)),
})
