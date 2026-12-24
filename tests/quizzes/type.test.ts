import { compare, hash } from 'bcryptjs'
import { beforeEach, expect, test } from 'vitest'
import { activityForm, changeActivity, createActivity } from '../../server/core/activities.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { ownData } from '../../server/modules/quizzes/own-data.ts'
import { quizType } from '../../server/modules/quizzes/type.ts'
import { activityInput } from '../../shared/course.ts'
import { type QuizSettings, quizDefaults, reviewDefaults } from '../../shared/quizzes.ts'
import { makeScene, right } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})

const reload = ({ id }: { id: number }) => s.t.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
const settingsOf = async (quiz: { id: number }) => (await activityForm(await s.teacherCtx(), await reload(quiz))).settings as QuizSettings
const quizRow = ({ id }: { id: number }) => s.t.db.selectFrom('quizzes').selectAll().where('activity_id', '=', id).executeTakeFirstOrThrow()

async function create(settings: Partial<QuizSettings>) {
  const section = await s.t.make.section({ course_id: s.course.id })
  const form = activityInput.parse({ title: 'Week 1 quiz', section_id: section.id, settings: { ...quizDefaults, ...settings } })
  return createActivity(await s.teacherCtx(), s.course.id, 'quiz', form)
}
async function edit(quiz: { id: number }, settings: Partial<QuizSettings>, values: object = {}) {
  const ctx = await s.teacherCtx()
  const now = await reload(quiz)
  const old = await activityForm(ctx, now)
  return changeActivity(ctx, now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
}
const refused = (...fields: string[]) => ({ cause: { fields: Object.fromEntries(fields.map((field) => [`settings.${field}`, expect.any(String)])) } })

test('a teacher makes a quiz', async () => {
  const quiz = await create({
    ...{
      max_attempts: null,
      time_limit: 2,
      time_limit_unit: 'hours',
      grading_method: 'latest',
      shuffle_within: true,
      password: 'open sesame',
      delay_first: 1,
      delay_first_unit: 'days',
      max_points: 20,
    },
    review: { ...reviewDefaults, open: { ...reviewDefaults.open, attempt: false } },
  })
  const row = await quizRow(quiz)
  expect(row).toMatchObject({ max_attempts: null, time_limit_minutes: 120, delay_first_seconds: 86400, grading_method: 'latest', shuffle_within: true })
  expect(await compare('open sesame', row.password as string)).toBe(true)
  // Without the attempt there is nothing of it to show either.
  expect((row.review as unknown as QuizSettings['review']).open).toEqual({
    attempt: false,
    correct: false,
    marks: true,
    specific: false,
    general: false,
    answer: false,
    overall: true,
  })
  expect(await settingsOf(quiz)).toMatchObject({ max_points: 20, password: '', has_password: true, time_limit: 2, time_limit_unit: 'hours' })
  expect(await s.t.db.selectFrom('quiz_sections').select('position').where('activity_id', '=', quiz.id).execute()).toEqual([{ position: 1 }])
})

test('only who may change the quiz gets the tabs to do so', async () => {
  const { id: activityId } = await s.quiz()
  const tabs = async (person: typeof s.teacher) => (await s.t.as(person).core.activity({ activityId })).tabs.map((tab) => tab.label)
  expect(await tabs(s.teacher)).toEqual(['Quiz', 'Settings', 'Questions', 'Results', 'Overrides'])
  expect(await tabs(await s.t.make.assistant(s.course))).toEqual(['Quiz', 'Results'])
  expect(await tabs(s.student)).toEqual([])
})

test('wrong settings are refused at their fields', async () => {
  const quiz = await create({})
  await expect(edit(quiz, { max_attempts: 0, max_points: 0, pass_points: 7 })).rejects.toMatchObject(refused('max_attempts', 'max_points'))
  await expect(edit(quiz, { pass_points: 101 })).rejects.toMatchObject(refused('pass_points'))
  await expect(edit(quiz, { behaviour: 'magic' as 'deferred', navigation: 'sideways' as 'free' })).rejects.toMatchObject(refused('behaviour', 'navigation'))
  for (const field of ['delay_first', 'delay_later', 'grace', 'time_limit'] as const) {
    await expect(edit(quiz, { time_expiry_action: 'grace', [field]: 25_000, [`${field}_unit`]: 'days' })).rejects.toMatchObject(refused(field))
  }
  await edit(quiz, { delay_first: 365, delay_first_unit: 'days' })
  expect((await quizRow(quiz)).delay_first_seconds).toBe(365 * 86400)
})

test('the password stays until it is replaced or removed', async () => {
  const quiz = await create({ password: 'first' })
  const now = async () => (await quizRow(quiz)).password
  await edit(quiz, { max_points: 50 })
  expect(await compare('first', (await now()) as string)).toBe(true)
  await edit(quiz, { password: 'second' })
  expect(await compare('second', (await now()) as string)).toBe(true)
  await edit(quiz, { remove_password: true })
  expect(await now()).toBeNull()
})

test('overall feedback takes boundaries in percent or in marks', async () => {
  const quiz = await create({ max_points: 20, band_texts: ['Excellent', 'Good', 'Try again'], band_bounds: ['90%', '10'] })
  const bands = await s.t.db.selectFrom('quiz_feedback_bands').select(['min_percent', 'text']).where('activity_id', '=', quiz.id).orderBy('min_percent', 'desc').execute()
  expect(bands).toEqual([
    { min_percent: 90, text: 'Excellent' },
    { min_percent: 50, text: 'Good' },
    { min_percent: 0, text: 'Try again' },
  ])
  expect((await settingsOf(quiz)).band_bounds.slice(0, 2)).toEqual(['90%', '50%'])
  await expect(edit(quiz, { band_bounds: ['50%', '90%'] })).rejects.toMatchObject(refused('band_bounds.1'))
  await expect(edit(quiz, { band_bounds: ['50%'] })).rejects.toMatchObject(refused('band_bounds.1'))
})

test('every setting survives opening and saving the form', async () => {
  const quiz = await s.quiz({
    ...{ time_limit_minutes: 90, time_expiry_action: 'grace', grace_seconds: 7200, max_attempts: 12, grading_method: 'average', questions_per_page: 3, navigation: 'sequential' },
    ...{ shuffle_within: true, behaviour: 'interactive', builds_on_last: true, show_user_picture: 'small', decimals_grade: 1, decimals_marks: 3 },
    ...{ delay_first_seconds: 3600, delay_later_seconds: 172_800, password: await hash('first', 4) },
  })
  const row = async () => {
    const { updated_at: _, review: __, ...rest } = await quizRow(quiz)
    return rest
  }
  const before = await row()
  expect(await settingsOf(quiz)).toMatchObject({ time_limit: 90, grace: 2, grace_unit: 'hours', delay_later: 2, delay_later_unit: 'days' })
  await edit(quiz, {})
  expect(await row()).toEqual(before)
})

test('a copy has the same questions, and a reset removes attempts and personal overrides only', async () => {
  const quiz = await s.quiz({ password: await hash('first', 4) }, {}, [])
  const question = await s.t.make.questionIn(quiz, 'single_choice', {}, { mark: 3 })
  await s.t.make.quizFeedbackBand({ activity_id: quiz.id, min_percent: 0, text: 'Well done' })
  const id = await s.start(quiz, s.student, 'first')
  await s.save(id, 'single_choice', right.single_choice)
  await s.submit(id)
  await s.t.make.quizOverride({ activity_id: quiz.id, user_id: s.student.id, max_attempts: 9 })
  const group = await s.t.make.groupOf(s.course, [s.student])
  await s.t.make.quizOverride({ activity_id: quiz.id, group_id: group.id, max_attempts: 9 })

  const copy = await duplicateActivity(await s.teacherCtx(), await reload(quiz))
  const count = async (table: 'quiz_attempts' | 'quiz_overrides' | 'quiz_slots', { id }: { id: number }) =>
    (await s.t.db.selectFrom(table).select('id').where('activity_id', '=', id).execute()).length
  expect(await s.t.db.selectFrom('quiz_slots').select(['question_id', 'mark']).where('activity_id', '=', copy.id).execute()).toEqual([{ question_id: question.id, mark: 3 }])
  expect((await settingsOf(copy)).band_texts[0]).toBe('Well done')
  expect((await quizRow(copy)).password).toBe((await quizRow(quiz)).password)
  expect([await count('quiz_attempts', copy), await count('quiz_overrides', copy)]).toEqual([0, 0])

  expect(await quizType.submitters(s.t.ctx, quiz)).toEqual([s.student.id])
  await quizType.reset(s.t.ctx, quiz)
  expect([await count('quiz_attempts', quiz), await count('quiz_overrides', quiz), await count('quiz_slots', quiz)]).toEqual([0, 1, 1])
})

test('a copy in another course takes its questions along', async () => {
  const quiz = await s.quiz({}, {}, [])
  const question = await s.t.make.questionIn(quiz, 'single_choice')
  await s.t.make.quizSlot({ activity_id: quiz.id, random_category_id: question.category_id, random_subcategories: true })
  const section = await s.t.make.section()
  const copy = await duplicateActivity(await s.teacherCtx(), await reload(quiz), section)
  const slots = await s.t.db.selectFrom('quiz_slots').selectAll().where('activity_id', '=', copy.id).orderBy('position').execute()
  const found = await s.t.db
    .selectFrom('questions')
    .innerJoin('question_categories as c', 'c.id', 'questions.category_id')
    .innerJoin('question_versions as v', 'v.question_id', 'questions.id')
    .select(['questions.id', 'c.id as category', 'c.course_id', 'v.name'])
    .where('c.course_id', '=', section.course_id)
    .execute()
  expect(found).toEqual([{ id: slots[0]?.question_id, category: slots[1]?.random_category_id, course_id: section.course_id, name: 'Closest planet' }])
  expect(found[0]?.id).not.toBe(question.id)
})

test('a quiz without questions can be seen but not taken', async () => {
  const quiz = await create({})
  await expect(s.start(quiz)).rejects.toThrow('This quiz is not ready yet.')
  expect((await s.t.as(s.teacher).quizzes.home({ activityId: quiz.id })).staff?.problem).toBe('This quiz has no questions yet.')
})

test('another grading method works out the scores again', async () => {
  const quiz = await s.quiz({ max_attempts: null })
  await s.finished(quiz)
  await s.finished(quiz, s.student, {})
  expect(await s.gradeOf(quiz)).toBe(100)
  await edit(quiz, { grading_method: 'latest' })
  expect(await s.gradeOf(quiz)).toBe(0)
})

test('a new completion rule counts attempts that are already finished', async () => {
  const quiz = await s.quiz()
  await s.finished(quiz)
  await s.start(quiz, await s.t.make.student(s.course))
  await edit(quiz, {}, { completion_rule: 'submitted' })
  expect(await s.completions(quiz)).toBe(1)
})

test('a copy of your own data has what you answered and no key', async () => {
  const quiz = await s.quiz({}, {}, ['short_answer'])
  await s.finished(quiz, s.student, { short_answer: { text: 'Rome' } })
  const mine = await ownData(s.t.ctx, s.student.id)
  expect(mine).toMatchObject({ quiz_attempts: [{ quiz: 'Week one', number: 1, answers: [{ text: 'Rome' }] }] })
  expect(JSON.stringify(mine)).not.toContain('Paris')
  expect(await ownData(s.t.ctx, s.teacher.id)).toEqual({ quiz_attempts: [] })
})
