import { beforeEach, describe, expect, test } from 'vitest'
import type { Response } from '../../shared/questions.ts'
import { blankForm, questionForm, wildcardsIn } from '../../shared/questions-form.ts'
import { type Bank, expectMissing, openBank, wrong } from './bank-scene.ts'
import { type Fields, formNames, formOf, forms } from './scene.ts'

let bank: Bank
let courseId: number
beforeEach(async () => {
  bank = await openBank()
  courseId = bank.course.id
})
const api = () => bank.t.as(bank.teacher).questions
const open = (given: Partial<Parameters<ReturnType<typeof api>['editor']>[0]>) => api().editor({ courseId, questionId: null, type: null, categoryId: null, quizId: null, ...given })
type Sent = Parameters<ReturnType<typeof api>['save']>[0]
const save = (given: Partial<Sent> & Pick<Sent, 'form'>) =>
  api().save({ courseId, questionId: null, quizId: null, page: null, category_id: bank.category, id_number: '', tags: '', status: 'ready', ...given })
const nothingSaved = async () => expect(await bank.versions()).toEqual([])

describe('writing', () => {
  test.each(formNames)('a teacher writes: %s', async (name) => {
    const [type, fields] = forms[name]
    const { id, message } = await save({ form: formOf(type, fields), tags: 'Week 1, planets, week 1' })
    expect(message).toBe('Question saved.')
    const [made] = await bank.versions()
    expect(made).toMatchObject({ question_id: id, type, kept_type: type, status: 'ready', number: 1, created_by: bank.teacher.id, category_id: bank.category })
    expect((await bank.tagsOf(id)).sort()).toEqual(['planets', 'week 1'])

    // The page opens again, and one more save adds a version instead of a question.
    const again = await open({ questionId: id })
    expect(again).toMatchObject({ version: 1, values: { tags: 'week 1, planets', form: { type, name: `A ${type}` } } })
    await save({ questionId: id, ...again.values })
    const all = await bank.versions()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ number: 2, content: made?.content, answer_key: made?.answer_key })
  })

  test('a new question starts blank in the usual category', async () => {
    const child = await bank.t.make.questionCategory({ course_id: courseId, parent_id: bank.category })
    expect((await open({ type: 'essay' })).values).toEqual({ category_id: bank.category, id_number: '', tags: '', status: 'ready', form: blankForm('essay') })
    expect((await open({ type: 'essay', categoryId: child.id })).values.category_id).toBe(child.id)
  })

  test('one or several answers is a setting, and no other type changes', async () => {
    const id = await bank.example('single choice')
    const { values } = await open({ questionId: id })
    const [first, ...rest] = (values.form as { choices: Fields[] }).choices
    await save({ questionId: id, ...values, form: { ...values.form, type: 'multiple_choice', choices: [first, { ...rest[0], fraction: 0 }, rest[1]] } as never })
    expect(await bank.versions()).toMatchObject([{ type: 'multiple_choice', kept_type: 'multiple_choice', number: 2 }])
    await expectMissing(() => save({ questionId: id, form: formOf('essay') }))
  })

  test('a new question from a quiz goes into that quiz', async () => {
    const quiz = await bank.t.make.quiz({ course_id: courseId, title: 'Week one' })
    for (const page of [1, 2]) await bank.t.make.questionIn(quiz, 'essay', {}, { page })
    const slots = () => bank.t.db.selectFrom('quiz_slots').select(['question_id', 'page', 'mark']).where('activity_id', '=', quiz.id).orderBy('position').execute()
    expect((await open({ type: 'description', quizId: quiz.id })).quiz).toEqual({ id: quiz.id, title: 'Week one' })

    const intro = { quizId: quiz.id, page: 1, form: formOf('description') }
    expect((await save({ ...intro, status: 'draft' })).message).toBe('Question saved as a draft. Set it to Ready and add it from the question bank to use it in this quiz.')
    expect(await slots()).toHaveLength(2)

    const { id } = await save(intro)
    expect((await slots())[1]).toEqual({ question_id: id, page: 1, mark: 0 })
  })

  test('attempts already started keep what they have', async () => {
    const id = await bank.example('single choice')
    const quiz = await bank.t.make.quiz({ course_id: courseId })
    const attempt = await bank.t.make.quizAttempt({ activity_id: quiz.id })
    const before = await bank.t.make.quizAnswer({ quiz_attempt_id: attempt.id, question_id: id })
    const { values } = await open({ questionId: id })

    expect((await save({ questionId: id, ...values, form: { ...values.form, text: 'New wording' } })).message).toBe(
      'Question saved. Attempts already started keep the old version.',
    )
    const after = await bank.t.db.selectFrom('quiz_answers').selectAll().where('id', '=', before.id).executeTakeFirstOrThrow()
    expect([after.question, after.answer_key]).toEqual([before.question, before.answer_key])
    expect((await bank.versions())[0]?.text).toBe('New wording')
  })

  test('mistakes stand at their field', async () => {
    const fields = (type: Parameters<typeof blankForm>[0], given: Fields = {}) =>
      questionForm.safeParse({ ...blankForm(type), name: 'N', text: 'T', ...given }).error?.issues.map((issue) => issue.path.join('.'))
    expect(fields('single_choice', { name: '', text: ' ' })).toEqual(['name', 'text'])
    expect(fields('single_choice', { default_mark: 0 })).toEqual(['default_mark'])
    expect(fields('single_choice', { numbering: 'roman' })).toEqual(['numbering'])
    expect(fields('single_choice', { choices: [{ id: 'a', text: 'A', fraction: 37, feedback: '' }] })).toEqual(['choices.0.fraction'])
    expect(fields('numeric', { answers: [{ text: 'three', fraction: 100, feedback: '', tolerance: 0 }] })).toEqual(['answers.0.text'])
    expect(fields('matching', { pairs: [{ stem: 'Dog', answer: '' }] })).toEqual(['pairs.0.answer'])

    await expect(save({ form: { ...blankForm('single_choice'), name: 'N', text: 'T' } })).rejects.toMatchObject(wrong({ 'form.choices': 'Write at least two choices.' }))
    await expect(save({ form: blankForm('single_choice') })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await nothingSaved()
  })

  test('the numbers a formula uses', () => {
    expect(wildcardsIn('A {width} by {height} field', '{width} * {height}')).toEqual(['width', 'height'])
  })

  test('nothing of another course is taken', async () => {
    const foreign = await bank.t.make.question()
    const elsewhere = await bank.t.make.quiz()
    const mine = await bank.t.make.page({ course_id: courseId })
    const id = await bank.example('essay')
    const form = formOf('essay')
    await expectMissing(
      () => open({ type: 'magic' }),
      () => open({}),
      () => open({ questionId: foreign.id }),
      () => open({ type: 'essay', categoryId: foreign.category_id }),
      () => open({ type: 'essay', quizId: elsewhere.id }),
      () => open({ type: 'essay', quizId: mine.id }),
      () => save({ form, category_id: foreign.category_id }),
      () => save({ form, quizId: elsewhere.id }),
      () => save({ form, questionId: id, category_id: foreign.category_id }),
      () => save({ form, questionId: foreign.id }),
    )
    expect(await bank.versions()).toHaveLength(2)
  })
})

describe('trying out', () => {
  const start = async (questionId: number, behaviour: 'deferred' | 'adaptive' | 'immediate' | 'interactive' = 'deferred', version: number | null = null) =>
    api().preview({ courseId, questionId, version, behaviour })

  test.each(formNames)('staff try out: %s', async (name) => {
    const id = await bank.example(name)
    const { held, question, ...rest } = await start(id)
    expect(rest).toMatchObject({ number: 1, canCheck: false, hinting: false, last: null, result: null })
    expect(JSON.stringify(question)).not.toMatch(/fraction|correct|Look for the tilt/)

    const fill = await api().previewFill({ courseId, held })
    const right = await api().previewFinish({ courseId, held, response: fill as Response })
    if (question.type === 'essay' || question.type === 'description') return expect(right.result?.share).toBe(0)
    expect(right.result?.share).toBe(1)
    expect((await api().previewFinish({ courseId, held, response: null })).result?.share).toBe(0)
    expect(await bank.t.db.selectFrom('quiz_attempts').select('id').execute()).toEqual([])
  })

  test('a person marks an essay', async () => {
    const { held } = await start(await bank.example('essay'))
    expect((await api().previewFinish({ courseId, held, response: { text: 'Because of the tilt.' } })).result?.share).toBeNull()
  })

  test('a preview follows the chosen behaviour', async () => {
    const id = await bank.example('matching', { penalty: 50, hints: [{ text: 'Look again', clear: true, count: true }] })
    const at = async (behaviour: Parameters<typeof start>[1]) => {
      const { held } = await start(id, behaviour)
      return { courseId, held }
    }
    const deferred = await at('deferred')
    const right = (await api().previewFill(deferred)) as { pairs: Record<string, string> }
    await expectMissing(() => api().previewCheck({ ...deferred, response: right }))
    const [first, second] = Object.keys(right.pairs) as [string, string]
    const half = { pairs: { ...right.pairs, [first]: right.pairs[second] as string } }

    const immediate = await at('immediate')
    await expect(api().previewCheck({ ...immediate, response: null })).rejects.toMatchObject(wrong({ answer: 'Answer the question before you check it.' }))
    expect((await api().previewCheck({ ...immediate, response: right })).result?.share).toBe(1)

    // Half of the mark is lost for the first, wrong try.
    const once = await api().previewCheck({ ...(await at('interactive')), response: half })
    expect(once).toMatchObject({ hinting: true, canCheck: false, result: null, last: { hint: 'Look again', left: 1, right: 1 } })
    await expectMissing(() => api().previewCheck({ courseId, held: once.held, response: right }))
    const again = await api().previewAgain({ courseId, held: once.held, response: half })
    expect(again.response).toEqual({ pairs: { [second]: right.pairs[second] } })
    expect(again.step).toMatchObject({ hinting: false, last: { hint: '' } })
    expect((await api().previewCheck({ courseId, held: again.step.held, response: right })).result?.share).toBe(0.5)

    const adaptive = await api().previewCheck({ ...(await at('adaptive')), response: right })
    expect(adaptive).toMatchObject({ canCheck: true, result: null, last: { state: 'correct' } })
    expect((await api().previewFinish({ courseId, held: adaptive.held, response: right })).result?.share).toBe(1)
  })

  test('an answer that cannot be read is an error', async () => {
    const { held } = await start(await bank.example('numerical'))
    await expect(api().previewFinish({ courseId, held, response: { text: 'three' } })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      cause: { fields: { answer: expect.stringContaining('Enter a number') } },
    })
  })

  test('an older version can be tried out', async () => {
    const id = await bank.example('essay', { text: 'First wording' })
    await save({ questionId: id, form: formOf('essay', { text: 'Second wording' }) })
    expect((await start(id)).question.prompt).toBe('Second wording')
    expect(await start(id, 'deferred', 1)).toMatchObject({ number: 1, question: { prompt: 'First wording' } })
    await expectMissing(
      () => start(id, 'deferred', 9),
      () => start(id, 'deferred', 9_999_999_999),
    )
  })

  test('what the browser holds cannot be changed or used in another course', async () => {
    const { held } = await start(await bank.example('single choice'))
    const other = await bank.t.make.course()
    await bank.t.make.enrolment({ course_id: other.id, user_id: bank.teacher.id, role: 'teacher' })
    await expectMissing(
      () => api().previewFill({ courseId, held: `${held.slice(0, -4)}AAAA` }),
      () => api().previewFill({ courseId, held: '{}' }),
      () => api().previewFill({ courseId: other.id, held }),
    )
  })
})
