import { sql } from 'kysely'
import { z } from 'zod'
import { round } from '../../../shared/grades.ts'
import { type QuestionType, shorten } from '../../../shared/questions.ts'
import { counted, headingInput, markField, maxPointsInput, perPageInput, pickedInput, randomInput } from '../../../shared/questions-pages.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, activity as rights } from '../../rights/index.ts'
import { problem } from '../quizzes/draw.ts'
import { quizOf } from '../quizzes/rows.ts'
import * as bank from './bank.ts'
import * as contents from './contents.ts'
import type { Version } from './engine.ts'
import { remark } from './remark.ts'

/** "Questions" of a quiz: what it contains, in which order and on which page. */

const id = z.number().int().min(0)
const inQuiz = z.object({ activityId: id })
const onSlot = inQuiz.extend({ slotId: id })
const onSection = inQuiz.extend({ sectionId: id })
/** Where questions are added. Null: at the end. */
const page = z.number().int().min(1).max(100_000)
const pool = randomInput.omit({ count: true })

async function editable(ctx: PersonContext, activityId: number): Promise<Activity> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'quiz') missing()
  allow(await rights.update(ctx, activity))
  return activity
}

/** The slots with all the page shows of them. The answer keys stay here. */
async function slotsOf(ctx: Context, activityId: number) {
  const rows = await ctx.db
    .selectFrom('quiz_slots as s')
    .leftJoin('questions as q', 'q.id', 's.question_id')
    .leftJoin('question_categories as c', 'c.id', 's.random_category_id')
    .leftJoin('question_versions as v', (join) =>
      join
        .onRef('v.question_id', '=', 's.question_id')
        .on('v.number', '=', sql<number>`coalesce(s.version, (select max(number) from question_versions where question_id = s.question_id))`),
    )
    .select(['s.id', 's.section_id', 's.position', 's.page', 's.mark', 's.version', 's.question_id', 's.random_category_id', 's.random_subcategories', 's.random_tags'])
    .select(['q.status', 'q.deleted_at', 'c.name as category', 'v.type', 'v.name', sql<string | null>`left(v.text, 1000)`.as('text')])
    .select([
      sql<number[]>`array(select number from question_versions where question_id = s.question_id order by number desc)`.as('versions'),
      sql<boolean>`exists (select from quiz_answers join quiz_attempts on quiz_attempts.id = quiz_answers.quiz_attempt_id
        where quiz_answers.question_id = s.question_id and quiz_attempts.activity_id = s.activity_id)`.as('used'),
    ])
    .where('s.activity_id', '=', activityId)
    .orderBy('s.position')
    .orderBy('s.id')
    .execute()

  let number = 0
  return rows.map(({ id, section_id, position, page, mark, version, versions, ...row }) => ({
    ...{ id, section_id, position, page, mark, version, versions },
    /** Null for text between the questions. */
    number: row.type === 'description' ? null : ++number,
    question:
      row.question_id === null
        ? null
        : {
            id: row.question_id,
            type: (row.type ?? 'description') as QuestionType,
            name: row.name ?? '',
            text: shorten(row.text ?? '', 120),
            draft: row.status === 'draft',
            deleted: row.deleted_at !== null,
            /** Attempts at it can be marked again. */
            used: row.used && row.type !== 'essay' && row.type !== 'description',
          },
    random:
      row.random_category_id === null
        ? null
        : { category_id: row.random_category_id, category: row.category ?? '', subcategories: row.random_subcategories, tags: (row.random_tags as string[] | null) ?? [] },
  }))
}

const options = async (ctx: Context, courseId: number) => (await bank.tree(ctx, courseId)).map(({ id, name, depth, count }) => ({ id, name, depth, count }))

/** Every change answers with what to say about it. */
const says = (message: string) => ({ message })
const added = (count: number) => says(counted(count, ':count question added.', ':count questions added.'))

export const contentsRouter = router({
  show: person.input(inQuiz).query(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    const [quiz, item, slots, sections] = await Promise.all([
      quizOf(ctx, activity.id),
      gradebook.findColumn(ctx, activity.id),
      slotsOf(ctx, activity.id),
      contents.sectionsOf(ctx, activity),
    ])
    return {
      title: activity.title,
      courseId: activity.course_id,
      visible: activity.is_visible,
      max_points: item?.max_points ?? 100,
      per_page: quiz.questions_per_page,
      total: round(
        slots.reduce((sum, slot) => sum + (slot.number === null ? 0 : slot.mark), 0),
        2,
      ),
      count: slots.length,
      lastPage: slots.at(-1)?.page ?? 1,
      /** Why no attempt can start. An empty quiz says so itself. */
      problem: slots.length > 0 ? await problem(ctx, activity) : null,
      sections: sections.map(({ id, heading, shuffle }) => ({ id, heading: heading ?? '', shuffle, slots: slots.filter((slot) => slot.section_id === id) })),
    }
  }),

  saveMaxPoints: person.input(inQuiz.extend(maxPointsInput.shape)).mutation(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    await gradebook.updateItem(ctx, await gradebook.itemFor(ctx, activity), { max_points: input.max_points })
    return says('Maximum grade saved.')
  }),
  repaginate: person.input(inQuiz.extend(perPageInput.shape)).mutation(async ({ ctx, input }) => {
    await contents.repaginate(ctx, await editable(ctx, input.activityId), input.per_page)
    return says('The questions are on new pages.')
  }),

  // ---- One question of the quiz

  saveMark: person.input(onSlot.extend(markField.shape)).mutation(async ({ ctx, input }) => {
    await contents.changeSlot(ctx, await editable(ctx, input.activityId), input.slotId, { mark: input.mark })
    return says('Mark saved. It counts for new attempts.')
  }),
  /** version: null for always the latest. */
  useVersion: person.input(onSlot.extend({ version: id.nullable() })).mutation(async ({ ctx, input: { activityId, slotId, version } }) => {
    const activity = await editable(ctx, activityId)
    const { question_id } = await contents.slot(ctx, activity, slotId)
    if (version !== null) await bank.version(ctx, found(question_id), version)
    await contents.changeSlot(ctx, activity, found(question_id === null ? null : slotId), { version })
    return says(version === null ? 'This quiz now uses the latest version.' : `This quiz now uses version ${version}.`)
  }),
  move: person.input(onSlot.extend({ by: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    await contents.move(ctx, activity, input.slotId, input.by)
    const [{ position, page }, all] = await Promise.all([contents.slot(ctx, activity, input.slotId), countOf(ctx, activity.id)])
    return says(`Question is now number ${position} of ${all}, on page ${page}.`)
  }),
  /** After a drag. to counts from 0 on that page. */
  drop: person.input(onSlot.extend({ page, to: z.number().int().min(0).max(100_000) })).mutation(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    await contents.drop(ctx, activity, input.slotId, input.page, input.to)
    const [{ position, page }, all] = await Promise.all([contents.slot(ctx, activity, input.slotId), countOf(ctx, activity.id)])
    return says(`Question is now number ${position} of ${all}, on page ${page}.`)
  }),
  changeBreak: person.input(onSlot).mutation(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    await contents.toggleBreak(ctx, activity, input.slotId)
    const { position, page } = await contents.slot(ctx, activity, input.slotId)
    return says(`Pages changed. Question ${position} is on page ${page}.`)
  }),
  remove: person.input(inQuiz.extend({ slotIds: z.array(id).min(1).max(1000) })).mutation(async ({ ctx, input }) => {
    const count = await contents.remove(ctx, await editable(ctx, input.activityId), input.slotIds)
    if (count === 0) missing()
    return says(counted(count, 'Question removed from the quiz. It is still in the question bank.', ':count questions removed from the quiz. They are still in the question bank.'))
  }),
  /** Marks earlier attempts again with the answer key of the version this quiz uses. */
  remark: person.input(onSlot).mutation(async ({ ctx, input }) => {
    const activity = await editable(ctx, input.activityId)
    const slot = await contents.slot(ctx, activity, input.slotId)
    const version = await bank.version(ctx, found(slot.question_id), slot.version)
    if (version.type === 'essay' || version.type === 'description') missing()
    const { updated, by_hand, changed } = await remark(ctx, activity, version.question_id, version as Version)
    return says(
      [
        counted(updated, 'Updated the right answer in :count attempt.', 'Updated the right answer in :count attempts.'),
        by_hand > 0 && `Skipped ${by_hand} marked by a person.`,
        changed > 0 && `Skipped ${changed} that showed other choices.`,
      ]
        .filter(Boolean)
        .join(' '),
    )
  }),

  // ---- Sections

  addSection: person.input(inQuiz.extend({ page })).mutation(async ({ ctx, input }) => {
    const section = await contents.addSection(ctx, await editable(ctx, input.activityId), input.page)
    return 'problem' in section ? { ...says(section.problem), id: null } : { ...says('Section added. Give it a name.'), id: section.id }
  }),
  renameSection: person.input(onSection.extend(headingInput.shape)).mutation(async ({ ctx, input }) => {
    await contents.changeSection(ctx, await editable(ctx, input.activityId), input.sectionId, { heading: input.heading || null })
    return says('Section heading saved.')
  }),
  shuffleSection: person.input(onSection.extend({ shuffle: z.boolean() })).mutation(async ({ ctx, input }) => {
    await contents.changeSection(ctx, await editable(ctx, input.activityId), input.sectionId, { shuffle: input.shuffle })
    return says(input.shuffle ? 'The questions of this section are mixed in each attempt.' : 'The questions of this section keep their order.')
  }),
  removeSection: person.input(onSection).mutation(async ({ ctx, input }) => {
    await contents.removeSection(ctx, await editable(ctx, input.activityId), input.sectionId)
    return says('Section heading deleted. Its questions stay.')
  }),

  // ---- Adding

  /** What the dialog "from question bank" offers: the newest ready questions of a category. categoryId: null for the usual one. */
  offered: person
    .input(inQuiz.extend({ categoryId: id.nullable(), subcategories: z.boolean(), search: z.string().trim().max(100) }))
    .query(async ({ ctx, input: { activityId, categoryId, subcategories, search } }) => {
      const { id, course_id } = await editable(ctx, activityId)
      const category = categoryId === null ? await bank.defaultFor(ctx, course_id) : (await bank.category(ctx, course_id, categoryId)).id
      const [categories, questions, slots] = await Promise.all([
        options(ctx, course_id),
        bank.offered(ctx, course_id, category, subcategories, search),
        ctx.db.selectFrom('quiz_slots').select('question_id').where('activity_id', '=', id).execute(),
      ])
      const inQuiz = new Set(slots.map((slot) => slot.question_id))
      return {
        category_id: category,
        categories,
        questions: questions.map((question) => ({ ...question, type: question.type as QuestionType, text: shorten(question.text, 80), in_quiz: inQuiz.has(question.id) })),
      }
    }),
  add: person.input(inQuiz.extend({ page: page.nullable(), ...pickedInput.shape })).mutation(async ({ ctx, input }) => {
    return added(await contents.add(ctx, await editable(ctx, input.activityId), input.picked, input.page))
  }),

  /** What the dialog of a random question needs. slotId: the one that is being changed. */
  pool: person
    .input(inQuiz.extend({ ...pool.shape, category_id: id.nullable(), slotId: id.nullable() }))
    .query(async ({ ctx, input: { activityId, category_id, subcategories, tags, slotId } }) => {
      const activity = await editable(ctx, activityId)
      const category = category_id === null ? await bank.defaultFor(ctx, activity.course_id) : (await bank.category(ctx, activity.course_id, category_id)).id
      const [categories, allTags, left] = await Promise.all([
        options(ctx, activity.course_id),
        bank.tagsInUse(ctx, activity.course_id),
        contents.leftIn(ctx, activity, { category_id: category, subcategories, tags }, slotId),
      ])
      return { category_id: category, categories, tags: allTags, left }
    }),
  addRandom: person.input(inQuiz.extend({ page: page.nullable(), ...randomInput.shape })).mutation(async ({ ctx, input: { activityId, page, ...random } }) => {
    await contents.addRandom(ctx, await editable(ctx, activityId), random, page)
    return added(random.count)
  }),
  changeRandom: person.input(onSlot.extend(pool.shape)).mutation(async ({ ctx, input: { activityId, slotId, ...random } }) => {
    await contents.changeRandom(ctx, await editable(ctx, activityId), slotId, random)
    return says('Random question changed. It counts for new attempts.')
  }),
})

const countOf = async (ctx: Context, activityId: number): Promise<number> =>
  (
    await ctx.db
      .selectFrom('quiz_slots')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('activity_id', '=', activityId)
      .executeTakeFirstOrThrow()
  ).count
