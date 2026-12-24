import { beforeEach, expect, test } from 'vitest'
import { grade } from '../../server/modules/quizzes/grading.ts'
import type { Response } from '../../shared/questions.ts'
import type { Row } from '../kit/index.ts'
import { type Bank, expectMissing, openBank, queriesOf, wrong } from './bank-scene.ts'

let bank: Bank
let quiz: Row<'activities'>
let student: Row<'users'>
beforeEach(async () => {
  bank = await openBank()
  quiz = await bank.t.make.quiz({ course_id: bank.course.id, title: 'Week one' })
  student = await bank.t.make.student(bank.course, { name: 'Stella Student' })
})
type Person = Row<'users'>
const as = (person: Person = bank.teacher) => bank.t.as(person).questions.marking

/** A question for each kind, answered by this student in an attempt that was handed in. */
async function attempt(answers: [{ id: number }, Response | null][], status = 'submitted', person: Person = student) {
  const made = await bank.t.make.quizAttempt({ activity_id: quiz.id, user_id: person.id, status, submitted_at: status === 'in_progress' ? null : new Date() })
  for (const [question, response] of answers) await bank.t.make.quizAnswer({ quiz_attempt_id: made.id, question_id: question.id, response: response as object })
  if (status === 'submitted') await grade(bank.t.ctx, made.id)
  return made
}
let theEssay: { id: number } | undefined
beforeEach(() => {
  theEssay = undefined
})
async function essay(person: Person = student) {
  theEssay ??= await bank.t.make.questionIn(quiz, 'essay')
  return attempt([[theEssay, { text: 'My essay' }]], 'submitted', person)
}
const answersOf = (attemptId: number) => bank.t.db.selectFrom('quiz_answers').selectAll().where('quiz_attempt_id', '=', attemptId).orderBy('position').execute()
const only = async (attemptId: number) => (await answersOf(attemptId))[0] as Row<'quiz_answers'>
const statusOf = async (id: number) => (await bank.t.db.selectFrom('quiz_attempts').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status
const gradeOf = async (person: Person = student) => bank.t.db.selectFrom('grades').select(['points', 'graded_by']).where('user_id', '=', person.id).executeTakeFirst()

type Mark = { points?: string; comment?: string }
/** The page as somebody has it open: what is changed there, and saved with what stood there before. */
async function openPage(attemptId: number, person: Person = bank.teacher) {
  let before = (await as(person).attempt({ attemptId })).marks
  let now = structuredClone(before)
  return {
    fill: (id: number, mark: Mark) => {
      now[id] = { ...(now[id] as { points: string; comment: string }), ...mark }
    },
    async save() {
      const marks = Object.entries(now).map(([id, mark]) => ({ id: Number(id), ...mark, before: before[id] as { points: string; comment: string } }))
      const saved = await as(person).save({ attemptId, marks })
      before = saved.marks
      now = structuredClone(before)
      return saved
    },
    /** What the page does after it was told about a newer mark. */
    async look() {
      before = (await as(person).attempt({ attemptId })).marks
    },
  }
}
/** One changed mark. */
async function mark(attemptId: number, id: number, given: Mark, person?: Person) {
  const page = await openPage(attemptId, person)
  page.fill(id, given)
  return page.save()
}

test('who sees and marks attempts', async () => {
  const people = await bank.t.everybody(bank.course)
  const { id: attemptId } = await essay(people.student)
  const { id: other } = await essay(people.otherStudent)
  const outside = { guest: 'login', stranger: 404, student: 403, otherStudent: 403 } as const
  const staff = { ...outside, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await people.expectRights(({ questions }) => questions.marking.list({ activityId: quiz.id, status: '', page: 1 }), staff)
  await people.expectRights(({ questions }) => questions.marking.attempt({ attemptId }), staff)
  await people.expectRights(({ questions }) => questions.marking.save({ attemptId, marks: [] }), staff)
  // In separate groups an assistant only reaches their own.
  await people.expectRights(({ questions }) => questions.marking.attempt({ attemptId: other }), { ...staff, assistant: 403 })
  expect((await as(people.assistant).list({ activityId: quiz.id, status: '', page: 1 })).rows.map((row) => row.id)).toEqual([attemptId])
  expect((await as(people.assistant).save({ attemptId, marks: [] })).next).toBeNull()
})

test('an activity of another kind has no attempts', async () => {
  const page = await bank.t.make.page({ course_id: bank.course.id })
  await expectMissing(
    () => as().list({ activityId: page.id, status: '', page: 1 }),
    () => as().attempt({ attemptId: 0 }),
  )
})

test('the list shows this quiz only and can be filtered', async () => {
  const mine = await essay()
  const others: Person[] = []
  for (const status of ['graded', 'in_progress', 'abandoned']) {
    others.push(await bank.t.make.student(bank.course))
    await attempt([[theEssay as { id: number }, null]], status, others.at(-1))
  }
  await bank.t.make.quizAttempt({ status: 'submitted' })
  const list = async (status: string) => (await as().list({ activityId: quiz.id, status: status as '', page: 1 })).rows
  expect((await list('')).map((row) => row.name).sort()).toEqual([student, ...others].map((one) => one.name).sort())
  expect(await list('submitted')).toMatchObject([{ id: mine.id, name: 'Stella Student', status: 'submitted', own: false }])
  expect(await list('abandoned')).toHaveLength(1)
  expect(await list('nonsense')).toHaveLength(4)
})

test('the number of queries does not grow with the list or with the questions', async () => {
  const pages = [() => as().list({ activityId: quiz.id, status: '', page: 1 }), () => as().attempt({ attemptId: first.id })]
  const first = await essay()
  await as().list({ activityId: quiz.id, status: '', page: 1 })
  const few = [await queriesOf(bank.t, pages[0] as () => Promise<unknown>), await queriesOf(bank.t, pages[1] as () => Promise<unknown>)]
  for (let count = 0; count < 5; count++) {
    await essay(await bank.t.make.student(bank.course))
    await bank.t.make.quizAnswer({ quiz_attempt_id: first.id, marked_by: (await bank.t.make.user()).id, points: 1 })
  }
  expect([await queriesOf(bank.t, pages[0] as () => Promise<unknown>), await queriesOf(bank.t, pages[1] as () => Promise<unknown>)]).toEqual(few)
})

test('an assistant marks an essay and the grade follows', async () => {
  const assistant = await bank.t.make.assistant(bank.course)
  const choice = await bank.t.make.questionIn(quiz)
  const written = await bank.t.make.questionIn(quiz, 'essay', { answer_key: { grader_info: 'Look for the tilt' } }, { mark: 4 })
  const { id: attemptId } = await attempt([
    [choice, { selected: ['a1'] }],
    [written, { text: 'Because of the tilt.' }],
  ])
  const [auto, answer] = (await answersOf(attemptId)) as [Row<'quiz_answers'>, Row<'quiz_answers'>]
  const page = await as(assistant).attempt({ attemptId })
  expect(page).toMatchObject({ student: 'Stella Student', number: 1, finished: true, hasNext: false, quiz: { title: 'Week one', canChange: false } })
  expect(page.answers).toMatchObject([
    { needsMark: false, marker: null, information: '' },
    { needsMark: true, max_points: 4, information: 'Look for the tilt', review: { response: { text: 'Because of the tilt.' } } },
  ])
  expect(page.marks).toEqual({ [auto.id]: { points: '1', comment: '' }, [answer.id]: { points: '', comment: '' } })

  expect((await mark(attemptId, answer.id, { points: '2.5', comment: 'Good start.' }, assistant)).message).toBe('Marks saved. This attempt is fully marked.')
  const [autoAfter, after] = await answersOf(attemptId)
  expect(after).toMatchObject({ points: 2.5, feedback: 'Good start.', marked_by: assistant.id, response: { text: 'Because of the tilt.' } })
  expect(autoAfter?.marked_by).toBeNull()
  expect(await statusOf(attemptId)).toBe('graded')
  expect(await gradeOf()).toEqual({ points: 70, graded_by: null })
  expect((await as().attempt({ attemptId })).answers[1]?.marker).toBe(assistant.name)
})

test('an essay without a mark can wait', async () => {
  const { id: attemptId } = await essay()
  expect((await (await openPage(attemptId)).save()).message).toBe('Marks saved. Some answers still need a mark.')
  expect(await statusOf(attemptId)).toBe('submitted')
})

test('the mark of an essay can change but not be taken back', async () => {
  const { id: attemptId } = await essay()
  const { id } = await only(attemptId)
  await mark(attemptId, id, { points: '1' })
  await expect(mark(attemptId, id, { points: '' })).rejects.toMatchObject(wrong({ [`marks.${id}.points`]: 'Enter a mark.' }))
  await mark(attemptId, id, { points: '0' })
  expect((await gradeOf())?.points).toBe(0)
})

test.each(['1.01', '-0.5', 'lots', '0.123'])('a mark outside the range is refused: %s', async (points) => {
  const { id: attemptId } = await essay()
  const { id } = await only(attemptId)
  await expect(mark(attemptId, id, { points })).rejects.toMatchObject(wrong({ [`marks.${id}.points`]: expect.any(String) }))
  expect((await only(attemptId)).points).toBeNull()
})

test('an automatic mark can be corrected and given back', async () => {
  const { id: attemptId } = await attempt([[await bank.t.make.questionIn(quiz), { selected: ['a2'] }]])
  const { id } = await only(attemptId)
  await mark(attemptId, id, { points: '0.5' })
  expect(await only(attemptId)).toMatchObject({ marked_by: bank.teacher.id, points: 0.5 })
  await mark(attemptId, id, { points: '' })
  expect(await only(attemptId)).toMatchObject({ marked_by: null, points: 0 })
})

test('a mark that changed while the page was open is left alone', async () => {
  const choice = await bank.t.make.questionIn(quiz)
  const { id: attemptId } = await attempt([
    [choice, { selected: ['a2'] }],
    [await bank.t.make.questionIn(quiz, 'essay'), { text: 'My essay' }],
  ])
  const [auto, written] = (await answersOf(attemptId)) as [Row<'quiz_answers'>, Row<'quiz_answers'>]
  const page = await openPage(attemptId)

  await bank.t.db
    .updateTable('question_versions')
    .set({ answer_key: JSON.stringify({ correct: ['a2'] }) })
    .where('question_id', '=', choice.id)
    .execute()
  const slot = await bank.t.db.selectFrom('quiz_slots').select('id').where('question_id', '=', choice.id).executeTakeFirstOrThrow()
  await bank.t.as(bank.teacher).questions.contents.remark({ activityId: quiz.id, slotId: slot.id })

  page.fill(written.id, { points: '1' })
  expect((await page.save()).marks[auto.id]?.points).toBe('1')
  expect((await answersOf(attemptId))[0]).toMatchObject({ marked_by: null, points: 1 })
  expect((await gradeOf())?.points).toBe(100)
})

test('two markers do not undo each other', async () => {
  const { id: attemptId } = await attempt([
    [await bank.t.make.questionIn(quiz), { selected: ['a2'] }],
    [await bank.t.make.questionIn(quiz, 'essay'), { text: 'My essay' }],
  ])
  const [auto, written] = (await answersOf(attemptId)) as [Row<'quiz_answers'>, Row<'quiz_answers'>]
  const second = await openPage(attemptId, await bank.t.make.assistant(bank.course))
  const first = await openPage(attemptId)
  first.fill(auto.id, { points: '0.5' })
  first.fill(written.id, { points: '0.75', comment: 'Clear.' })
  await first.save()

  // The second marker has not touched the essay, so their empty field is no error.
  second.fill(auto.id, { comment: 'See page 3.' })
  await second.save()
  expect(await answersOf(attemptId)).toMatchObject([
    { marked_by: bank.teacher.id, points: 0.5, feedback: 'See page 3.' },
    { marked_by: bank.teacher.id, points: 0.75, feedback: 'Clear.' },
  ])
})

test('to replace a newer mark takes a second save', async () => {
  const { id: attemptId } = await essay()
  const { id } = await only(attemptId)
  const assistant = await bank.t.make.assistant(bank.course)
  const second = await openPage(attemptId, assistant)
  await mark(attemptId, id, { points: '0.75', comment: 'Clear.' })

  second.fill(id, { points: '0.25', comment: 'Too short.' })
  await expect(second.save()).rejects.toMatchObject(
    wrong({
      [`marks.${id}.points`]: 'This mark is now 0.75. It changed after you opened the page. Save again to use yours instead.',
      [`marks.${id}.comment`]: 'This feedback changed after you opened the page. Save again to replace it with yours.',
    }),
  )
  expect(await only(attemptId)).toMatchObject({ marked_by: bank.teacher.id, points: 0.75, feedback: 'Clear.' })
  await second.look()
  await second.save()
  expect(await only(attemptId)).toMatchObject({ marked_by: assistant.id, points: 0.25, feedback: 'Too short.' })
})

test('answers of another attempt cannot be marked', async () => {
  const { id: attemptId } = await essay()
  const other = await only((await essay(await bank.t.make.student(bank.course))).id)
  await expectMissing(() => as().save({ attemptId, marks: [{ id: other.id, points: '1', comment: 'x', before: { points: '', comment: '' } }] }))
  expect(await bank.t.db.selectFrom('quiz_answers').select(['points', 'feedback']).where('id', '=', other.id).executeTakeFirst()).toEqual({ points: null, feedback: null })
})

test('nobody marks their own attempt', async () => {
  const { id: attemptId } = await essay()
  await bank.t.db.updateTable('enrolments').set({ role: 'assistant' }).where('user_id', '=', student.id).execute()
  await expect(as(student).attempt({ attemptId })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await as(student).list({ activityId: quiz.id, status: '', page: 1 })).rows).toMatchObject([{ own: true }])
})

test('an open attempt can be read but not marked, and one never handed in not at all', async () => {
  const question = await bank.t.make.questionIn(quiz, 'essay')
  const { id: attemptId } = await attempt([[question, { text: 'Draft words' }]], 'in_progress')
  expect(await as().attempt({ attemptId })).toMatchObject({ finished: false, answers: [{ review: { response: { text: 'Draft words' } } }] })
  await expectMissing(() => as().save({ attemptId, marks: [] }))
  expect(await statusOf(attemptId)).toBe('in_progress')
  const { id: abandoned } = await attempt([[question, null]], 'abandoned', await bank.t.make.student(bank.course))
  await expect(as().attempt({ attemptId: abandoned })).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('the next one is the oldest that waits', async () => {
  const first = await essay()
  const second = await essay(await bank.t.make.student(bank.course))
  expect((await as().attempt({ attemptId: first.id })).hasNext).toBe(true)
  expect((await mark(first.id, (await only(first.id)).id, { points: '1' })).next).toBe(second.id)
  expect((await mark(second.id, (await only(second.id)).id, { points: '1' })).next).toBeNull()
})
