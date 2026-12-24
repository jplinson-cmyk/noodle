import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { behaviourKeys, isChoice, type QuestionType, questionTypeKeys, responseInput } from '../../../shared/questions.ts'
import { blankForm, questionInput, statuses } from '../../../shared/questions-form.ts'
import { bankFilter, categoryInput, counted, deleteCategoryInput, exportInput, importInput, moveInput, questionFiles, tagsInput } from '../../../shared/questions-pages.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { ofFile } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import { findCourse } from '../../rights/facts.ts'
import { allow, type CourseRow, course as rights } from '../../rights/index.ts'
import * as bank from './bank.ts'
import * as contents from './contents.ts'
import { contentsRouter } from './contents-router.ts'
import type { Version } from './engine.ts'
import { toForm, toVersion } from './fields.ts'
import { markingRouter } from './marking-router.ts'
import * as preview from './preview.ts'
import { exportQuestions, importQuestions } from './transfer.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const onQuestion = inCourse.extend({ questionId: id })
const onCategory = inCourse.extend({ categoryId: id })
const chosen = inCourse.extend({ ids: z.array(id).min(1).max(100) })
const held = inCourse.extend({ held: z.string().max(3_000_000) })
const answered = held.extend({ response: responseInput })

/** Only staff who may change the course work in its bank. Every procedure asks this first. */
async function editable(ctx: PersonContext, courseId: number): Promise<CourseRow> {
  const course = found(await findCourse(ctx, courseId))
  allow(await rights.update(ctx, course))
  return course
}

/** A quiz of this course, or a 404. */
async function quizIn(ctx: PersonContext, courseId: number, quizId: number | null): Promise<Activity | null> {
  if (quizId === null) return null
  const activity = await findActivity(ctx, quizId, courseId)
  return activity.type === 'quiz' ? activity : missing()
}

export const questionsRouter = router({
  // ---- The bank

  /** Everything the page of the bank shows. A category that is not there becomes the usual one. */
  bank: person.input(inCourse.extend({ categoryId: id.nullable(), filter: bankFilter })).query(async ({ ctx, input: { courseId, categoryId, filter } }) => {
    await editable(ctx, courseId)
    const categories = await bank.tree(ctx, courseId)
    const category = categories.find((one) => one.id === categoryId) ?? found(categories.find((one) => one.parent_id === null))
    const [tags, creators, list] = await Promise.all([bank.tagsInUse(ctx, courseId), bank.creators(ctx, courseId), bank.list(ctx, courseId, category.id, filter)])
    return { category: { id: category.id, name: category.name, info: category.info }, categories: categories.map(asOption), tags, creators, list }
  }),
  history: person.input(onQuestion).query(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.question(ctx, input.courseId, input.questionId)
    return bank.history(ctx, input.questionId)
  }),
  setStatus: person.input(onQuestion.extend({ status: z.enum(statuses) })).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    if ((await bank.changeAll(ctx, input.courseId, [input.questionId], { status: input.status })) === 0) missing()
  }),
  duplicate: person.input(onQuestion).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.duplicate(ctx, input.courseId, input.questionId)
  }),
  saveTags: person.input(onQuestion.extend(tagsInput.shape)).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.question(ctx, input.courseId, input.questionId)
    await bank.setTags(ctx, input.questionId, bank.tagsIn(input.tags))
  }),
  /** Quizzes that have them keep them. */
  delete: person.input(chosen).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    const count = await bank.changeAll(ctx, input.courseId, input.ids, { deleted_at: new Date() })
    if (count === 0) missing()
    return { count }
  }),
  move: person.input(chosen.extend(moveInput.shape)).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    const { id, name } = await bank.category(ctx, input.courseId, input.target)
    const count = await bank.changeAll(ctx, input.courseId, input.ids, { category_id: id })
    return { message: counted(count, ':count question moved to :category.', ':count questions moved to :category.').replace(':category', () => name) }
  }),

  // ---- Categories

  categories: person.input(inCourse).query(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    return bank.tree(ctx, input.courseId)
  }),
  /** categoryId: null for a new one. */
  saveCategory: person.input(inCourse.extend({ categoryId: id.nullable(), ...categoryInput.shape })).mutation(async ({ ctx, input: { courseId, categoryId, ...values } }) => {
    await editable(ctx, courseId)
    await bank.saveCategory(ctx, courseId, categoryId, values)
  }),
  moveCategory: person.input(onCategory.extend({ by: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.moveCategory(ctx, input.courseId, input.categoryId, input.by)
  }),
  deleteCategory: person.input(onCategory.extend(deleteCategoryInput.shape)).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.deleteCategory(ctx, input.courseId, input.categoryId, input.target)
  }),

  // ---- Files

  import: person.input(inCourse.extend(importInput.shape)).mutation(async ({ ctx, input }) => {
    const course = await editable(ctx, input.courseId)
    const into = await bank.category(ctx, course.id, input.category_id)
    const limits = await ctx.db.selectFrom('courses').select('max_upload_mb').where('id', '=', course.id).executeTakeFirstOrThrow()
    const { path } = await opened(ctx, input.file as string, { course: limits, only: questionFiles, field: 'file' })
    const { format, file_categories: fileCategories, match_grades: match, stop_on_error: allOrNothing } = input
    return importQuestions(ctx, course.id, into, { format, text: ofFile(await readFile(onDisk(path))), fileCategories, nearest: match === 'nearest', allOrNothing })
  }),
  /** The browser makes the file of it. */
  export: person.input(inCourse.extend(exportInput.shape)).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    const category = await bank.category(ctx, input.courseId, input.category_id)
    return exportQuestions(ctx, input.courseId, category, { format: input.format, subcategories: input.subcategories, writeCategories: input.write_categories })
  }),

  // ---- The editor

  /** questionId: null for a new one of this type. quizId: the quiz to go back to, and to put a new question in. */
  editor: person
    .input(inCourse.extend({ questionId: id.nullable(), type: z.string().max(30).nullable(), categoryId: id.nullable(), quizId: id.nullable() }))
    .query(async ({ ctx, input: { courseId, questionId, type, categoryId, quizId } }) => {
      await editable(ctx, courseId)
      const [quiz, categories, allTags] = await Promise.all([quizIn(ctx, courseId, quizId), bank.tree(ctx, courseId), bank.tagsInUse(ctx, courseId)])
      const around = { quiz: quiz && { id: quiz.id, title: quiz.title }, categories: categories.map(asOption), allTags }
      if (questionId === null) {
        if (!questionTypeKeys.includes(type as QuestionType)) missing()
        const category_id = categoryId === null ? await bank.defaultFor(ctx, courseId) : (await bank.category(ctx, courseId, categoryId)).id
        return { ...around, version: null, values: { category_id, id_number: '', tags: '', status: 'ready' as const, form: blankForm(type as QuestionType) } }
      }
      const question = await bank.question(ctx, courseId, questionId)
      const [latest, tags] = await Promise.all([bank.version(ctx, questionId), bank.tagsOf(ctx, questionId)])
      return {
        ...around,
        version: latest.number,
        values: {
          category_id: question.category_id,
          id_number: question.id_number ?? '',
          tags: tags.join(', '),
          status: question.status as (typeof statuses)[number],
          form: toForm(latest as Version & { name: string; default_mark: number }),
        },
      }
    }),
  /** page: where in the quiz a new question goes. Null: at the end. */
  save: person
    .input(inCourse.extend({ questionId: id.nullable(), quizId: id.nullable(), page: id.nullable(), ...questionInput.shape }))
    .mutation(async ({ ctx, input: { courseId, questionId, quizId, page, form, id_number, tags, ...values } }) => {
      await editable(ctx, courseId)
      const [quiz] = await Promise.all([quizIn(ctx, courseId, quizId), bank.category(ctx, courseId, values.category_id)])
      const question = { ...values, id_number: id_number || null, tags: bank.tagsIn(tags), version: toVersion(form) }
      const saved = await inTransaction(ctx, async (ctx) => {
        if (questionId === null) {
          const [made] = await bank.add(ctx, [question])
          if (quiz && question.status === 'ready') await contents.add(ctx, quiz, [made as number], page)
          return made as number
        }
        const { type } = await bank.question(ctx, courseId, questionId)
        // Only the two kinds of multiple choice change into each other.
        if (type !== form.type && !(isChoice(type) && isChoice(form.type))) missing()
        await bank.change(ctx, questionId, question)
        return questionId
      })
      return { id: saved, message: await savedMessage(ctx, saved, questionId === null && quiz !== null && question.status === 'draft') }
    }),

  // ---- Trying a question out

  /** version: null for the latest. */
  preview: person.input(onQuestion.extend({ version: id.nullable(), behaviour: z.enum(behaviourKeys) })).query(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    await bank.question(ctx, input.courseId, input.questionId)
    return preview.start(ctx, input.courseId, input.questionId, input.version, input.behaviour)
  }),
  previewFill: person.input(held).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    return preview.fillIn(input.courseId, input.held)
  }),
  previewCheck: person.input(answered).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    return preview.checkAnswer(input.courseId, input.held, input.response)
  }),
  previewAgain: person.input(answered).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    return preview.tryAgain(input.courseId, input.held, input.response)
  }),
  previewFinish: person.input(answered).mutation(async ({ ctx, input }) => {
    await editable(ctx, input.courseId)
    return preview.finish(input.courseId, input.held, input.response)
  }),

  // ---- In a quiz

  contents: contentsRouter,
  marking: markingRouter,
})

/** For the menus. */
const asOption = ({ id, name, depth, count }: bank.Category) => ({ id, name, depth, count })

async function savedMessage(ctx: PersonContext, questionId: number, waits: boolean): Promise<string> {
  if (waits) return 'Question saved as a draft. Set it to Ready and add it from the question bank to use it in this quiz.'
  const used = await ctx.db.selectFrom('quiz_answers').select('id').where('question_id', '=', questionId).limit(1).executeTakeFirst()
  return used ? 'Question saved. Attempts already started keep the old version.' : 'Question saved.'
}
