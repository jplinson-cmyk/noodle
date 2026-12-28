import { beforeEach, describe, expect, test } from 'vitest'
import { draw } from '../../server/modules/quizzes/draw.ts'
import { grade } from '../../server/modules/quizzes/grading.ts'
import type { Response } from '../../shared/questions.ts'
import type { Row } from '../kit/index.ts'
import { type Bank, expectMissing, openBank, wrong } from './bank-scene.ts'

let bank: Bank
let quiz: Row<'activities'>
let activityId: number
beforeEach(async () => {
  bank = await openBank()
  quiz = await bank.t.make.quiz({ course_id: bank.course.id, title: 'Week one' })
  activityId = quiz.id
})
const api = () => bank.t.as(bank.teacher).questions.contents
type Make = Bank['t']['make']['questionIn']
const inQuiz = (kind?: Parameters<Make>[1], version?: Parameters<Make>[2], slot?: Parameters<Make>[3]) => bank.t.make.questionIn(quiz, kind, version, slot)
const slots = () => bank.t.db.selectFrom('quiz_slots').selectAll().where('activity_id', '=', activityId).orderBy('position').execute()
const slotOf = async (question: { id: number }) => (await slots()).find((slot) => slot.question_id === question.id)?.id as number
/** The slots of three new questions. */
async function three(): Promise<[number, number, number]> {
  const ids: number[] = []
  for (let count = 0; count < 3; count++) ids.push(await slotOf(await inQuiz()))
  return ids as [number, number, number]
}
const order = async () => (await slots()).map((slot) => [slot.id, slot.page])
const drawn = () => draw(bank.t.ctx, quiz, false, null)
const sections = () => bank.t.db.selectFrom('quiz_sections').selectAll().where('activity_id', '=', activityId).orderBy('position').execute()

/** What every procedure would be sent for this slot and section. */
const calls = (at: number, slotId: number, sectionId: number, categoryId: number) => {
  const on = { activityId: at, slotId }
  const pool = { category_id: categoryId, subcategories: true, tags: [] }
  return {
    show: (contents: ReturnType<typeof api>) => contents.show({ activityId: at }),
    offered: (contents: ReturnType<typeof api>) => contents.offered({ activityId: at, categoryId: null, subcategories: true, search: '' }),
    pool: (contents: ReturnType<typeof api>) => contents.pool({ activityId: at, slotId: null, ...pool }),
    saveMaxPoints: (contents: ReturnType<typeof api>) => contents.saveMaxPoints({ activityId: at, max_points: 50 }),
    repaginate: (contents: ReturnType<typeof api>) => contents.repaginate({ activityId: at, per_page: 1 }),
    saveMark: (contents: ReturnType<typeof api>) => contents.saveMark({ ...on, mark: 3 }),
    useVersion: (contents: ReturnType<typeof api>) => contents.useVersion({ ...on, version: null }),
    move: (contents: ReturnType<typeof api>) => contents.move({ ...on, by: 1 }),
    drop: (contents: ReturnType<typeof api>) => contents.drop({ ...on, page: 1, to: 0 }),
    changeBreak: (contents: ReturnType<typeof api>) => contents.changeBreak(on),
    remark: (contents: ReturnType<typeof api>) => contents.remark(on),
    addSection: (contents: ReturnType<typeof api>) => contents.addSection({ activityId: at, page: 1 }),
    renameSection: (contents: ReturnType<typeof api>) => contents.renameSection({ activityId: at, sectionId, heading: 'X' }),
    shuffleSection: (contents: ReturnType<typeof api>) => contents.shuffleSection({ activityId: at, sectionId, shuffle: true }),
    add: (contents: ReturnType<typeof api>) => contents.add({ activityId: at, page: null, picked: [1] }),
    addRandom: (contents: ReturnType<typeof api>) => contents.addRandom({ activityId: at, page: null, count: 1, ...pool }),
  }
}

describe('who may', () => {
  test('only staff who may change the quiz', async () => {
    const slotId = await slotOf(await inQuiz())
    // Enough for everybody who adds a random one.
    for (let count = 0; count < 5; count++) await bank.example('single choice')
    const people = await bank.t.everybody(bank.course)
    const all = calls(activityId, slotId, (await sections())[0]?.id as number, bank.category)
    for (const call of Object.values(all)) {
      await people.expectRights(({ questions }) => call(questions.contents), {
        ...{ guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403 },
        ...{ teacher: 'ok', manager: 'ok', administrator: 'ok' },
      })
    }
  })

  // These use up what they work on, so each person gets a new one.
  test('removing and changing what is there', async () => {
    await inQuiz()
    const people = await bank.t.everybody(bank.course)
    const staff = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
    const [section_id, pool] = [(await sections())[0]?.id as number, { category_id: bank.category, subcategories: true, tags: [] }]
    const random = await bank.t.make.quizSlot({ activity_id: activityId, section_id, question_id: null, random_category_id: bank.category })
    await people.expectRights(({ questions }) => questions.contents.changeRandom({ activityId, slotId: random.id, ...pool }), staff)
    await people.expectRights(async ({ questions }) => {
      const { id } = await bank.t.make.quizSlot({ activity_id: activityId, section_id })
      return questions.contents.remove({ activityId, slotIds: [id] })
    }, staff)
    await people.expectRights(async ({ questions }) => {
      const { id } = await bank.t.make.quizSection({ activity_id: activityId })
      return questions.contents.removeSection({ activityId, sectionId: id })
    }, staff)
  })

  test('a hidden quiz and an activity of another kind are not found', async () => {
    const hidden = await bank.t.make.quiz({ course_id: bank.course.id, is_visible: false })
    const student = await bank.t.make.student(bank.course)
    const page = await bank.t.make.page({ course_id: bank.course.id })
    await expectMissing(
      () => bank.t.as(student).questions.contents.show({ activityId: hidden.id }),
      () => api().show({ activityId: page.id }),
      () => api().show({ activityId: 0 }),
    )
  })

  test('slots and sections of another quiz cannot be touched', async () => {
    await inQuiz()
    const other = await bank.t.make.quiz({ course_id: bank.course.id })
    const foreign = await bank.t.make.questionIn(other)
    const slot = await bank.t.db.selectFrom('quiz_slots').selectAll().where('question_id', '=', foreign.id).executeTakeFirstOrThrow()
    const all = calls(activityId, slot.id, slot.section_id, bank.category)
    await expectMissing(
      ...(['saveMark', 'useVersion', 'move', 'drop', 'changeBreak', 'remark', 'renameSection', 'shuffleSection'] as const).map((name) => () => all[name](api())),
      () => api().removeSection({ activityId, sectionId: slot.section_id }),
      () => api().remove({ activityId, slotIds: [slot.id] }),
    )
    expect(await bank.t.db.selectFrom('quiz_slots').selectAll().where('id', '=', slot.id).executeTakeFirst()).toEqual(slot)
  })
})

describe('the page', () => {
  test('lists the questions with marks and total', async () => {
    await inQuiz('single_choice', {}, { mark: 2.5 })
    await inQuiz('description', {}, { mark: 0 })
    await inQuiz('essay', {}, { mark: 1 })
    const page = await api().show({ activityId })
    expect(page).toMatchObject({ count: 3, total: 3.5, max_points: 100, visible: true, problem: null })
    expect(page.sections[0]?.slots.map((slot) => [slot.number, slot.question?.name])).toEqual([
      [1, 'Closest planet'],
      [null, 'Read this'],
      [2, 'Seasons'],
    ])
    expect(JSON.stringify(page)).not.toMatch(/answer_key|correct|content/)
  })

  test('an empty quiz has no problem yet', async () => {
    expect(await api().show({ activityId })).toMatchObject({ count: 0, total: 0, problem: null, lastPage: 1, sections: [{ heading: '', slots: [] }] })
  })

  test('marks and the maximum grade', async () => {
    const slotId = await slotOf(await inQuiz())
    expect(await api().saveMark({ activityId, slotId, mark: 2.5 })).toEqual({ message: 'Mark saved. It counts for new attempts.' })
    expect((await api().show({ activityId })).total).toBe(2.5)
    for (const mark of [-1, 1.234, 1_000_000]) await expect(api().saveMark({ activityId, slotId, mark })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await api().saveMaxPoints({ activityId, max_points: 40 })
    expect((await api().show({ activityId })).max_points).toBe(40)
    await expect(api().saveMaxPoints({ activityId, max_points: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('order and pages', () => {
  test('questions move across pages', async () => {
    const [a, b, c] = await three()
    await api().repaginate({ activityId, per_page: 2 })
    expect(await order()).toEqual([
      [a, 1],
      [b, 1],
      [c, 2],
    ])
    // First onto the page before, then past the neighbour.
    expect((await api().move({ activityId, slotId: c, by: -1 })).message).toBe('Question is now number 3 of 3, on page 1.')
    expect(await order()).toEqual([
      [a, 1],
      [b, 1],
      [c, 1],
    ])
    await api().move({ activityId, slotId: c, by: -1 })
    expect((await order()).map(([id]) => id)).toEqual([a, c, b])
    // Already the first.
    await api().move({ activityId, slotId: a, by: -1 })
    await api().drop({ activityId, slotId: a, page: 1, to: 2 })
    expect(await order()).toEqual([
      [c, 1],
      [b, 1],
      [a, 1],
    ])
    await api().drop({ activityId, slotId: a, page: 1, to: 0 })
    expect((await order()).map(([id]) => id)).toEqual([a, c, b])
  })

  test('page breaks and pages of a size', async () => {
    const [a, b, c] = await three()
    await api().repaginate({ activityId, per_page: 0 })
    await api().changeBreak({ activityId, slotId: b })
    expect((await order()).map(([, page]) => page)).toEqual([1, 2, 2])
    await api().changeBreak({ activityId, slotId: b })
    expect((await order()).map(([, page]) => page)).toEqual([1, 1, 1])
    await api().repaginate({ activityId, per_page: 1 })
    expect((await order()).map(([, page]) => page)).toEqual([1, 2, 3])
    expect((await api().show({ activityId })).per_page).toBe(1)
    await expect(api().repaginate({ activityId, per_page: 51 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })

    // A section starts on a new page, so the count starts again there.
    const d = await slotOf(await inQuiz())
    await api().addSection({ activityId, page: 2 })
    await api().repaginate({ activityId, per_page: 2 })
    expect(await order()).toEqual([
      [a, 1],
      [b, 2],
      [c, 2],
      [d, 3],
    ])
  })

  test('two changes at once leave no place twice', async () => {
    const [a, b, c] = await three()
    await Promise.all([api().move({ activityId, slotId: a, by: 1 }), api().move({ activityId, slotId: c, by: -1 }), api().changeBreak({ activityId, slotId: b })])
    expect((await slots()).map((slot) => slot.position)).toEqual([1, 2, 3])
  })

  test('sections have a heading and can be mixed', async () => {
    const [a, b] = await three()
    await api().repaginate({ activityId, per_page: 1 })
    expect(await api().addSection({ activityId, page: 1 })).toEqual({ message: 'A section already starts at this question.', id: null })
    const { id } = await api().addSection({ activityId, page: 2 })
    const sectionId = id as number
    await api().renameSection({ activityId, sectionId, heading: 'Part two' })
    await expect(api().renameSection({ activityId, sectionId, heading: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await drawn()).map((one) => one.heading)).toEqual([null, 'Part two', null])
    await api().shuffleSection({ activityId, sectionId, shuffle: true })
    expect(await sections()).toMatchObject([{ position: 1 }, { id: sectionId, heading: 'Part two', shuffle: true, position: 2 }])

    const first = (await sections())[0]?.id as number
    await expect(api().removeSection({ activityId, sectionId: first })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await api().removeSection({ activityId, sectionId })
    expect((await slots()).map((slot) => slot.section_id)).toEqual([first, first, first])
    expect((await order()).slice(0, 2)).toEqual([
      [a, 1],
      [b, 2],
    ])
  })
})

describe('adding', () => {
  test('only ready questions of this course, each once', async () => {
    const ready = await bank.example('single choice')
    const draft = await bank.example('essay', {}, { status: 'draft' })
    const foreign = await bank.t.make.question()
    const offered = () => api().offered({ activityId, categoryId: null, subcategories: true, search: '' })
    expect((await offered()).questions).toMatchObject([{ id: ready, in_quiz: false }])

    expect(await api().add({ activityId, page: null, picked: [ready, draft, foreign.id] })).toEqual({ message: '1 question added.' })
    expect((await offered()).questions).toMatchObject([{ id: ready, in_quiz: true }])
    // The same question twice in one quiz would be asked twice.
    expect(await api().add({ activityId, page: null, picked: [ready] })).toEqual({ message: '0 questions added.' })
    expect((await slots()).map((slot) => slot.question_id)).toEqual([ready])
    await expect(api().add({ activityId, page: null, picked: [] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expectMissing(
      () => api().offered({ activityId, categoryId: foreign.category_id, subcategories: true, search: '' }),
      () => api().addRandom({ activityId, page: null, category_id: foreign.category_id, subcategories: true, tags: [], count: 1 }),
    )
  })

  test('at the end pages fill up as the quiz says, on a chosen page all stay together', async () => {
    const ids = [await bank.example('essay'), await bank.example('ordering'), await bank.example('matching'), await bank.example('calculated')]
    await api().repaginate({ activityId, per_page: 2 })
    await api().add({ activityId, page: null, picked: ids.slice(0, 3) })
    expect((await slots()).map((slot) => [slot.question_id, slot.page])).toEqual([
      [ids[0], 1],
      [ids[1], 1],
      [ids[2], 2],
    ])
    await api().add({ activityId, page: 1, picked: ids.slice(3) })
    expect((await slots()).map((slot) => [slot.question_id, slot.page])).toEqual([
      [ids[0], 1],
      [ids[1], 1],
      [ids[3], 1],
      [ids[2], 2],
    ])
  })

  test('random questions stop when nothing is left to draw', async () => {
    const [first] = [await bank.example('single choice'), await bank.example('single choice'), await bank.example('description')]
    const pool = { category_id: bank.category, subcategories: true, tags: [] }
    const left = async () => (await api().pool({ activityId, slotId: null, ...pool })).left
    const add = (count: number) => api().addRandom({ activityId, page: null, count, ...pool })
    // A text is no question, so it is never drawn.
    expect(await left()).toBe(2)
    await expect(add(3)).rejects.toMatchObject(wrong({ count: 'Only 2 ready questions are left to draw here.' }))
    expect(await add(2)).toEqual({ message: '2 questions added.' })
    expect(await left()).toBe(0)
    expect(new Set((await drawn()).map((one) => one.question_id)).size).toBe(2)
    expect((await api().show({ activityId })).problem).toBeNull()

    await expect(add(1)).rejects.toMatchObject(wrong({ count: 'No ready question is left to draw here.' }))
    // A question that goes back to draft afterwards still warns.
    await bank.t.as(bank.teacher).questions.setStatus({ courseId: bank.course.id, questionId: first as number, status: 'draft' })
    expect((await api().show({ activityId })).problem).toContain('more random questions than')
  })

  test('a random question can be changed', async () => {
    const other = await bank.t.make.questionCategory({ course_id: bank.course.id })
    await bank.example('single choice')
    await bank.example('single choice', {}, { category_id: other.id, tags: ['hard'] })
    await api().addRandom({ activityId, page: null, category_id: bank.category, subcategories: true, tags: [], count: 1 })
    const slotId = (await slots())[0]?.id as number
    const pool = { category_id: other.id, subcategories: false, tags: ['hard'] }

    expect(await api().pool({ activityId, slotId, ...pool })).toMatchObject({ left: 1, tags: ['hard'] })
    expect((await api().changeRandom({ activityId, slotId, ...pool })).message).toContain('Random question changed.')
    expect((await slots())[0]).toMatchObject({ random_category_id: other.id, random_subcategories: false, random_tags: ['hard'] })
    // The slot that is being changed does not count itself.
    expect([(await api().pool({ activityId, slotId, ...pool })).left, (await api().pool({ activityId, slotId: null, ...pool })).left]).toEqual([1, 0])

    const fixed = await slotOf(await inQuiz())
    await expectMissing(
      () => api().changeRandom({ activityId, slotId: fixed, ...pool }),
      async () => api().changeRandom({ activityId, slotId, ...pool, category_id: (await bank.t.make.questionCategory()).id }),
      () => api().useVersion({ activityId, slotId, version: null }),
      () => api().remark({ activityId, slotId }),
    )
  })

  test('a slot can stay on an older version', async () => {
    const question = await inQuiz()
    await bank.t.make.questionVersion({
      question_id: question.id,
      number: 2,
      text: 'Second wording',
      content: { options: [{ id: 'a1', text: 'A' }] },
      answer_key: { correct: ['a1'] },
    })
    const slotId = await slotOf(question)
    const prompt = async () => (await drawn())[0]?.question.prompt
    expect(await prompt()).toBe('Second wording')
    expect((await api().useVersion({ activityId, slotId, version: 1 })).message).toBe('This quiz now uses version 1.')
    await expectMissing(() => api().useVersion({ activityId, slotId, version: 7 }))
    expect(await prompt()).toBe('Which planet is closest to the Sun?')
    expect((await api().show({ activityId })).sections[0]?.slots[0]).toMatchObject({ version: 1, versions: [2, 1], question: { text: 'Which planet is closest to the Sun?' } })
    await api().useVersion({ activityId, slotId, version: null })
    expect(await prompt()).toBe('Second wording')
  })

  test('what is taken out stays in the bank and in attempts', async () => {
    const question = await inQuiz()
    const other = await inQuiz()
    const [answer] = await attempt([[question, { selected: ['a1'] }]])
    expect((await api().remove({ activityId, slotIds: [await slotOf(question)] })).message).toBe('Question removed from the quiz. It is still in the question bank.')
    expect((await slots()).map((slot) => [slot.question_id, slot.position])).toEqual([[other.id, 1]])
    expect(await bank.versions()).toHaveLength(2)
    expect(await stored(answer as number)).toMatchObject({ question: { prompt: 'Which planet is closest to the Sun?' } })
    await inQuiz()
    expect((await api().remove({ activityId, slotIds: (await slots()).map((slot) => slot.id) })).message).toContain('2 questions removed')
  })
})

/** An attempt with these answers. Gives the ids of the answers. */
async function attempt(answers: [{ id: number }, Response][], status = 'submitted', student?: Row<'users'>): Promise<number[]> {
  const user = student ?? (await bank.t.make.student(bank.course))
  const { id } = await bank.t.make.quizAttempt({ activity_id: activityId, user_id: user.id, status, submitted_at: status === 'in_progress' ? null : new Date() })
  const ids: number[] = []
  for (const [question, response] of answers) ids.push((await bank.t.make.quizAnswer({ quiz_attempt_id: id, question_id: question.id, response: response as object })).id)
  return ids
}
const stored = (id: number) =>
  bank.t.db
    .selectFrom('quiz_answers')
    .innerJoin('quiz_attempts', 'quiz_attempts.id', 'quiz_answers.quiz_attempt_id')
    .selectAll('quiz_answers')
    .select(['quiz_attempts.status', 'quiz_attempts.user_id'])
    .where('quiz_answers.id', '=', id)
    .executeTakeFirstOrThrow()

describe('a corrected answer', () => {
  const change = (question: { id: number }, values: Record<string, object>) =>
    bank.t.db
      .updateTable('question_versions')
      .set(Object.fromEntries(Object.entries(values).map(([column, value]) => [column, JSON.stringify(value)])))
      .where('question_id', '=', question.id)
      .execute()

  test('reaches finished and open attempts of this quiz', async () => {
    const question = await inQuiz()
    const student = await bank.t.make.student(bank.course)
    const [wrongOne] = (await attempt([[question, { selected: ['a2'] }]], 'submitted', student)) as [number]
    const [open] = (await attempt([[question, { selected: ['a2'] }]], 'in_progress')) as [number]
    const points = async () => (await bank.t.db.selectFrom('grades').select('points').where('user_id', '=', student.id).executeTakeFirst())?.points
    await grade(bank.t.ctx, (await stored(wrongOne)).quiz_attempt_id)
    expect(await points()).toBe(0)

    expect((await api().show({ activityId })).sections[0]?.slots[0]?.question?.used).toBe(true)
    await change(question, { answer_key: { correct: ['a2'] } })
    expect((await api().remark({ activityId, slotId: await slotOf(question) })).message).toBe('Updated the right answer in 2 attempts.')
    expect(await points()).toBe(100)
    expect(await stored(open)).toMatchObject({ answer_key: { correct: ['a2'] }, points: null, status: 'in_progress' })
    expect(await bank.t.db.selectFrom('audit_events').select('id').where('name', '=', 'question.remarked').execute()).toHaveLength(1)
  })

  test('comes from the version the quiz uses', async () => {
    const question = await inQuiz()
    const [answer] = (await attempt([[question, { selected: ['a1'] }]])) as [number]
    const first = await bank.t.db.selectFrom('question_versions').selectAll().where('question_id', '=', question.id).executeTakeFirstOrThrow()
    await bank.t.make.questionVersion({ question_id: question.id, number: 2, type: 'single_choice', content: first.content, answer_key: { correct: ['a2'] } })
    const slotId = await slotOf(question)
    await api().useVersion({ activityId, slotId, version: 1 })
    expect((await api().remark({ activityId, slotId })).message).toBe('Updated the right answer in 1 attempt.')
    expect(await stored(answer)).toMatchObject({ answer_key: { correct: ['a1'] } })
    await api().useVersion({ activityId, slotId, version: null })
    expect((await api().remark({ activityId, slotId })).message).toBe('Updated the right answer in 1 attempt.')
    expect(await stored(answer)).toMatchObject({ answer_key: { correct: ['a2'] } })
  })

  test('leaves marks of a person, and attempts that never showed the choice', async () => {
    const question = await inQuiz()
    const [byHand] = (await attempt([[question, { selected: ['a2'] }]])) as [number]
    await bank.t.db.updateTable('quiz_answers').set({ points: 0.25, marked_by: bank.teacher.id }).where('id', '=', byHand).execute()
    const [old] = (await attempt([[question, { selected: ['a1'] }]])) as [number]
    await grade(bank.t.ctx, (await stored(old)).quiz_attempt_id)
    await change(question, {
      content: { options: ['Mercury', 'Venus', 'Vulcan'].map((text, index) => ({ id: index === 2 ? 'a9' : `a${index + 1}`, text })) },
      answer_key: { correct: ['a9'] },
    })
    expect((await api().remark({ activityId, slotId: await slotOf(question) })).message).toBe(
      'Updated the right answer in 0 attempts. Skipped 1 marked by a person. Skipped 1 that showed other choices.',
    )
    expect((await stored(byHand)).points).toBe(0.25)
    expect(await stored(old)).toMatchObject({ points: 1, answer_key: { correct: ['a1'] } })
  })

  test('is not there for an essay', async () => {
    const slotId = await slotOf(await inQuiz('essay'))
    await expectMissing(() => api().remark({ activityId, slotId }))
  })

  test('a calculated question keeps the numbers the student got', async () => {
    const id = await bank.example('calculated')
    await api().add({ activityId, page: null, picked: [id] })
    const [frozen] = await drawn()
    const { question, answer_key } = frozen as NonNullable<typeof frozen>
    const made = await bank.t.make.quizAttempt({ activity_id: activityId, status: 'submitted', submitted_at: new Date() })
    const { a, b } = answer_key.values as { a: number; b: number }
    const { id: answerId } = await bank.t.make.quizAnswer({ quiz_attempt_id: made.id, question_id: id, question, answer_key, response: { text: String(a * b) } })

    const { values } = await bank.t.as(bank.teacher).questions.editor({ courseId: bank.course.id, questionId: id, type: null, categoryId: null, quizId: null })
    const form = values.form as Extract<typeof values.form, { type: 'calculated' }>
    await bank.t.as(bank.teacher).questions.save({
      ...{ courseId: bank.course.id, questionId: id, quizId: null, page: null, ...values },
      form: { ...form, answers: form.answers.map((one) => ({ ...one, text: '{a} * {b}' })) },
    })
    expect((await api().remark({ activityId, slotId: await slotOf({ id }) })).message).toBe('Updated the right answer in 1 attempt.')
    expect(await stored(answerId)).toMatchObject({ points: 1, state: 'correct' })
  })
})
