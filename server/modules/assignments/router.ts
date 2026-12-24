import { z } from 'zod'
import { GRADING_METHODS, guideSchema, rubricSchema } from '../../../shared/advanced-grading.ts'
import { bodyText, commentText, filterSchema, overrideDates, returnFields } from '../../../shared/assignments.ts'
import { uploads } from '../../../shared/files.ts'
import { person, router } from '../../core/trpc.ts'
import { addComment, commentsOn } from './comments.ts'
import * as grader from './grader.ts'
import * as form from './grading-form.ts'
import { header } from './header.ts'
import * as home from './home.ts'
import { actionSchema, extensionSchema, listSchema, markSchema, targetSchema, typedSchema, worksheetSchema } from './inputs.ts'
import * as list from './list.ts'
import { deleteOverride, overrides, saveOverride } from './overrides.ts'
import { settingsForm } from './settings-form.ts'

const id = z.number().int().positive()
const activity = z.object({ activityId: id })
const kind = z.enum(['user', 'group'])
const methods = Object.keys(GRADING_METHODS) as [keyof typeof GRADING_METHODS, ...(keyof typeof GRADING_METHODS)[]]
/** What a student hands in. No assignment takes more than 20 files. */
const work = activity.extend({ body: bodyText, uploads: uploads(20), statement: z.boolean() })

export const assignmentsRouter = router({
  /* The page of the assignment */
  home: person.input(activity).query(({ ctx, input }) => home.home(ctx, input.activityId)),
  save: person.input(work).mutation(({ ctx, input: { activityId, ...sending } }) => home.save(ctx, activityId, sending)),
  submit: person.input(activity.extend({ statement: z.boolean() })).mutation(({ ctx, input }) => home.submitSaved(ctx, input.activityId, input.statement)),
  sendNewer: person.input(work.extend({ keep: z.array(id).max(20) })).mutation(({ ctx, input: { activityId, ...sending } }) => home.sendNewer(ctx, activityId, sending)),
  removeWork: person.input(activity).mutation(({ ctx, input }) => home.remove(ctx, input.activityId)),
  removeFile: person.input(activity.extend({ fileId: id })).mutation(({ ctx, input }) => home.removeOneFile(ctx, input.activityId, input.fileId)),

  comments: person.input(z.object({ submissionId: id })).query(({ ctx, input }) => commentsOn(ctx, input.submissionId)),
  comment: person.input(z.object({ submissionId: id, body: commentText })).mutation(({ ctx, input }) => addComment(ctx, input.submissionId, input.body)),

  /* The list of staff */
  header: person.input(activity).query(({ ctx, input }) => header(ctx, input.activityId)),
  list: person.input(listSchema).query(({ ctx, input }) => list.list(ctx, input)),
  change: person.input(actionSchema).mutation(({ ctx, input }) => list.apply(ctx, input)),
  extend: person.input(extensionSchema).mutation(({ ctx, input }) => list.extendFor(ctx, input)),
  release: person.input(activity).mutation(({ ctx, input }) => list.release(ctx, input.activityId)),
  revealNames: person.input(activity).mutation(({ ctx, input }) => list.reveal(ctx, input.activityId)),
  saveQuick: person.input(typedSchema).mutation(({ ctx, input }) => list.saveQuick(ctx, input)),
  importWorksheet: person.input(worksheetSchema).mutation(({ ctx, input }) => list.importWorksheet(ctx, input)),

  /* The page where one student is marked */
  grader: person.input(z.object({ target: targetSchema, show: filterSchema.catch('all') })).query(({ ctx, input }) => grader.grader(ctx, input)),
  mark: person.input(markSchema).mutation(({ ctx, input }) => grader.saveMark(ctx, input)),
  returnWork: person.input(returnFields.extend({ submissionId: id })).mutation(({ ctx, input }) => grader.returnWork(ctx, input)),
  removeFeedbackFile: person.input(z.object({ target: targetSchema, fileId: id })).mutation(({ ctx, input }) => grader.removeFeedbackFile(ctx, input)),

  /* Pages of teachers */
  settingsForm: person.input(z.object({ courseId: id, activityId: id.nullable() })).query(({ ctx, input }) => settingsForm(ctx, input.courseId, input.activityId)),
  gradingForm: person.input(activity).query(({ ctx, input }) => form.gradingForm(ctx, input.activityId)),
  setMethod: person.input(activity.extend({ method: z.enum(methods) })).mutation(({ ctx, input }) => form.setMethod(ctx, input.activityId, input.method)),
  saveRubric: person.input(rubricSchema.extend(activity.shape)).mutation(({ ctx, input: { activityId, ...data } }) => form.save(ctx, activityId, 'rubric', data)),
  saveGuide: person.input(guideSchema.extend(activity.shape)).mutation(({ ctx, input: { activityId, ...data } }) => form.save(ctx, activityId, 'guide', data)),
  overrides: person.input(activity.extend({ kind })).query(({ ctx, input }) => overrides(ctx, input.activityId, input.kind)),
  saveOverride: person.input(overrideDates.extend({ ...activity.shape, kind, id: id.nullable(), who: id.nullable() })).mutation(({ ctx, input }) => saveOverride(ctx, input)),
  deleteOverride: person.input(activity.extend({ id })).mutation(({ ctx, input }) => deleteOverride(ctx, input.activityId, input.id)),
})
