import { type SqlBool, sql } from 'kysely'
import { z } from 'zod'
import { answerMove, chapterForm, embedUrl, endingAt, fileName, folderPath, newFiles, pick } from '../../../shared/resources.ts'
import { type Activity, type Course, findActivity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found, missing, refuse } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, course as courseRights, activity as rights } from '../../rights/index.ts'
import { settingsOf as choiceSettings, countable, moveAnswers, removeAnswers, savePicks } from './answers.ts'
import { settingsOf as bookSettings, finishBook, readBook } from './book.ts'
import { chapterIn, chaptersOf, chaptersToPrint, deleteChapter, hideChapter, moveChapter, saveChapter } from './chapters.ts'
import { readChoice, readResponses } from './choice.ts'
import { courseOf } from './common.ts'
import { filesIn } from './file.ts'
import { addFiles, filesInside, settingsOf as folderSettings, place, viewOf } from './folder.ts'
import { linkOf } from './link.ts'
import { onCoursePage } from './on-course-page.ts'

const id = z.number().int().min(0)
const inActivity = z.object({ activityId: id })
const ofChapter = inActivity.extend({ chapterId: id })
const ofFile = inActivity.extend({ fileId: id })
const ofAnswers = inActivity.extend({ answers: z.array(id).max(10_000) })

const activityOf = async (ctx: Context, activityId: number, type: string): Promise<Activity> => {
  const activity = await findActivity(ctx, activityId)
  return activity.type === type ? activity : missing()
}

/** An activity of this type that the person may read. */
export async function readable(ctx: PersonContext, activityId: number, type: string): Promise<Activity> {
  const activity = await activityOf(ctx, activityId, type)
  allow(await rights.view(ctx, activity))
  return activity
}

/** One that the person may change. */
async function changeable(ctx: PersonContext, activityId: number, type: string): Promise<Activity> {
  const activity = await activityOf(ctx, activityId, type)
  allow(await rights.update(ctx, activity))
  return activity
}

/** A choice of which the person may read who picked what. */
export async function reportable(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await readable(ctx, activityId, 'choice')
  allow(await courseRights.viewReports(ctx, await courseOf(ctx, activity)))
  return activity
}

/** One that a student may answer now. */
async function answerable(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await activityOf(ctx, activityId, 'choice')
  allow(await rights.participate(ctx, activity))
  return activity
}

/** A file of this folder and no other. */
const fileIn = async (ctx: Context, activityId: number, fileId: number) => found((await files.of(ctx, 'activity', activityId, 'folder')).find((file) => file.id === fileId))

/** Only answers to this choice that this person sees on the page, whatever ids the browser sends. */
const chosen = async (ctx: Context, activity: Activity, ids: number[]) => sql<SqlBool>`(choice_answers.id = ${oneOf(ids)} and ${await countable(ctx, activity)})`

const courseWith = async (ctx: Context, courseId: number): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).where('deleted_at', 'is', null).executeTakeFirst())

/** Where the files stand that a settings form shows. */
const kept: Record<string, string> = { file: 'content', label: 'media', folder: 'folder' }

export const resourcesRouter = router({
  page: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id } = await readable(ctx, input.activityId, 'page')
    const page = await ctx.db.selectFrom('pages').select(['body', 'show_modified', 'updated_at']).where('activity_id', '=', id).executeTakeFirst()
    return { body: page?.body ?? '', modifiedAt: page?.show_modified ? page.updated_at : null }
  }),

  /** Null when the address is not there, such as after a restore that lost it. */
  link: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id } = await readable(ctx, input.activityId, 'link')
    const link = await linkOf(ctx, id)
    return { link: link && { url: link.url, display: link.display, embedUrl: embedUrl(link.url) } }
  }),

  /** Null when the file is not there. */
  file: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id, title } = await readable(ctx, input.activityId, 'file')
    return { title, shown: (await filesIn(ctx, [id])).get(id) ?? null }
  }),

  /** What the settings form of a file, a folder or a text area cannot know: the files that are there, and how large a new one can be. */
  settingsForm: person.input(z.object({ courseId: id, activityId: id.nullable() })).query(async ({ ctx, input }) => {
    const course = await courseWith(ctx, input.courseId)
    const activity = input.activityId === null ? null : await findActivity(ctx, input.activityId, course.id)
    allow(activity ? await rights.update(ctx, activity) : await rights.create(ctx, course))
    const own = activity && kept[activity.type] ? await files.of(ctx, 'activity', activity.id, kept[activity.type]) : []
    return { maxMb: await limitMb(ctx, course), files: own.map(files.view) }
  }),

  /** For the course page: what is printed on it. */
  onCoursePage: person.input(z.object({ courseId: id })).query(async ({ ctx, input }) => {
    const course = await courseWith(ctx, input.courseId)
    allow(await courseRights.view(ctx, course))
    return onCoursePage(ctx, course)
  }),

  // ---- Folder

  folder: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id } = await readable(ctx, input.activityId, 'folder')
    const { show_expanded, show_download } = await folderSettings(ctx, id)
    return { files: (await filesInside(ctx, [id])).map(viewOf), showExpanded: show_expanded, showDownload: show_download }
  }),

  /** The same files where a teacher puts them in order. */
  folderFiles: person.input(inActivity).query(async ({ ctx, input }) => {
    const activity = await changeable(ctx, input.activityId, 'folder')
    return { files: (await filesInside(ctx, [activity.id])).map(viewOf), maxMb: await limitMb(ctx, await courseOf(ctx, activity)) }
  }),

  addFiles: person.input(inActivity.extend(newFiles.shape)).mutation(async ({ ctx, input }) => {
    await addFiles(ctx, await changeable(ctx, input.activityId, 'folder'), input.uploads, folderPath(input.into), 'uploads')
  }),

  changeFile: person.input(ofFile.extend(fileName.shape)).mutation(async ({ ctx, input }) => {
    const { id } = await changeable(ctx, input.activityId, 'folder')
    const file = await fileIn(ctx, id, input.fileId)
    await place(ctx, file, folderPath(input.folder), input.name + file.name.slice(endingAt(file.name)))
  }),

  removeFile: person.input(ofFile).mutation(async ({ ctx, input }) => {
    const { id } = await changeable(ctx, input.activityId, 'folder')
    await files.remove(ctx, await fileIn(ctx, id, input.fileId))
  }),

  // ---- Book

  /** chapterId: the one to read, or null for the first. */
  book: person.input(inActivity.extend({ chapterId: id.nullable() })).query(async ({ ctx, input }) => {
    return readBook(ctx, await readable(ctx, input.activityId, 'book'), input.chapterId)
  }),

  /** Reading changes nothing, so the page says itself that somebody reads the last chapter. */
  finishBook: person.input(ofChapter).mutation(async ({ ctx, input }) => {
    await finishBook(ctx, await readable(ctx, input.activityId, 'book'), input.chapterId)
  }),

  printBook: person.input(inActivity.extend({ chapterId: id.nullable() })).query(async ({ ctx, input }) => {
    const activity = await readable(ctx, input.activityId, 'book')
    const [course, settings, chapters] = await Promise.all([courseOf(ctx, activity), bookSettings(ctx, activity.id), chaptersToPrint(ctx, activity.id, input.chapterId)])
    return { course: course.title, title: activity.title, intro: activity.intro, ...settings, chapters }
  }),

  /** The form of a chapter: of this one, or of a new one after `after` or at the end. */
  chapter: person.input(inActivity.extend({ chapterId: id.nullable(), after: id.nullable() })).query(async ({ ctx, input }) => {
    const { id } = await changeable(ctx, input.activityId, 'book')
    const { title, is_subchapter, body } = input.chapterId === null ? { title: '', is_subchapter: false, body: '' } : await chapterIn(ctx, id, input.chapterId)
    if (input.after !== null) await chapterIn(ctx, id, input.after)
    const [first] = await chaptersOf(ctx, id)
    return { values: { title, is_subchapter, body, image: null, image_alt: '' }, mustBeMain: first === undefined || first.id === input.chapterId }
  }),

  addChapter: person.input(inActivity.extend({ after: id.nullable(), form: chapterForm })).mutation(async ({ ctx, input }) => {
    return saveChapter(ctx, (await changeable(ctx, input.activityId, 'book')).id, { after: input.after }, input.form)
  }),

  changeChapter: person.input(ofChapter.extend({ form: chapterForm })).mutation(async ({ ctx, input }) => {
    return saveChapter(ctx, (await changeable(ctx, input.activityId, 'book')).id, { chapterId: input.chapterId }, input.form)
  }),

  moveChapter: person.input(ofChapter.extend({ step: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    await moveChapter(ctx, (await changeable(ctx, input.activityId, 'book')).id, input.chapterId, input.step)
  }),

  hideChapter: person.input(ofChapter.extend({ hidden: z.boolean() })).mutation(async ({ ctx, input }) => {
    await hideChapter(ctx, (await changeable(ctx, input.activityId, 'book')).id, input.chapterId, input.hidden)
  }),

  deleteChapter: person.input(ofChapter).mutation(async ({ ctx, input }) => {
    return deleteChapter(ctx, (await changeable(ctx, input.activityId, 'book')).id, input.chapterId)
  }),

  // ---- Choice

  choice: person.input(inActivity).query(async ({ ctx, input }) => readChoice(ctx, await readable(ctx, input.activityId, 'choice'))),

  pick: person.input(inActivity.extend(pick.shape)).mutation(async ({ ctx, input }) => {
    await savePicks(ctx, await answerable(ctx, input.activityId), input.picked)
  }),

  removePick: person.input(inActivity).mutation(async ({ ctx, input }) => {
    const activity = await answerable(ctx, input.activityId)
    if (!(await choiceSettings(ctx, activity.id)).allow_update) refuse()
    await removeAnswers(ctx, activity, sql<SqlBool>`choice_answers.user_id = ${ctx.user.id}`)
  }),

  responses: person.input(inActivity.extend({ group: id.nullable() })).query(async ({ ctx, input }) => {
    return readResponses(ctx, await reportable(ctx, input.activityId), input.group)
  }),

  moveResponses: person.input(ofAnswers.extend(answerMove.shape)).mutation(async ({ ctx, input }) => {
    const activity = await changeable(ctx, input.activityId, 'choice')
    await moveAnswers(ctx, activity, await chosen(ctx, activity, input.answers), input.to)
  }),

  deleteResponses: person.input(ofAnswers).mutation(async ({ ctx, input }) => {
    const activity = await changeable(ctx, input.activityId, 'choice')
    await removeAnswers(ctx, activity, await chosen(ctx, activity, input.answers))
  }),
})
