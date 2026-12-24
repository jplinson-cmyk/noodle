import { hash } from 'bcryptjs'
import { sql } from 'kysely'
import { beforeEach, describe, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import { deleteGroup } from '../../server/core/groups.ts'
import { expireOverdue } from '../../server/modules/quizzes/attempts.ts'
import { grade } from '../../server/modules/quizzes/grading.ts'
import { makeScene, right } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const at = (moment: string) => new Date(`${moment.replace(' ', 'T')}Z`)

describe('starting', () => {
  test('freezes the questions with their keys, and a second click goes on with the same attempt', async () => {
    const quiz = await s.quiz()
    const id = await s.start(quiz)
    expect(await s.start(quiz)).toBe(id)
    expect((await s.answers(id)).map((one) => [one.slot, one.question.type, one.max_points])).toEqual([
      [1, 'single_choice', 1],
      [2, 'multiple_choice', 1],
      [3, 'short_answer', 1],
      [4, 'numeric', 1],
    ])
    expect((await s.answer(id, 'single_choice')).answer_key).toMatchObject({ correct: ['a1'] })

    // What the teacher changes afterwards does not reach it.
    await s.t.db.updateTable('question_versions').set({ text: 'Changed', answer_key: '{"correct":["a3"]}' }).execute()
    await s.save(id, 'single_choice', right.single_choice)
    await s.submit(id)
    expect(await s.answer(id, 'single_choice')).toMatchObject({ points: 1, question: { prompt: 'Which planet is closest to the Sun?' } })
  })

  test('two clicks at the same moment give one attempt', async () => {
    const quiz = await s.quiz()
    const ids = await Promise.all([s.start(quiz), s.start(quiz), s.start(quiz)])
    expect(new Set(ids).size).toBe(1)
    expect(await s.answers(ids[0] as number)).toHaveLength(4)
  })

  test('ends at the first of the time limit, the closing date and the end of the course', async () => {
    const endOf = async (limit: number | null, closes: Date | null, courseEnds: Date | null) => {
      await s.t.db.updateTable('courses').set({ ends_at: courseEnds }).where('id', '=', s.course.id).execute()
      return (await s.attempt(await s.start(await s.quiz({ time_limit_minutes: limit }, { closes_at: closes })))).expires_at
    }
    expect(await endOf(null, null, null)).toBeNull()
    expect(await endOf(30, at('2026-02-04 12:00'), at('2026-02-05 00:00'))).toEqual(at('2026-02-04 10:30'))
    expect(await endOf(300, at('2026-02-04 12:00'), at('2026-02-05 00:00'))).toEqual(at('2026-02-04 12:00'))
    expect(await endOf(null, null, at('2026-02-05 00:00'))).toEqual(at('2026-02-05 00:00'))
  })

  test('stops at the number of attempts, and one that ran out counts', async () => {
    const quiz = await s.quiz({ max_attempts: 2, time_limit_minutes: 10, time_expiry_action: 'abandon' })
    await s.finished(quiz)
    await s.start(quiz)
    await s.t.at('2026-02-04 10:11')
    await expect(s.start(quiz)).rejects.toThrow('No more attempts are allowed.')
    const free = await s.quiz({ max_attempts: null })
    for (let round = 1; round <= 3; round++) expect((await s.attempt(await s.finished(free))).number).toBe(round)
  })

  test('is not possible without questions, before the quiz opens or after it closes', async () => {
    await expect(s.start(await s.quiz({}, {}, []))).rejects.toThrow('This quiz is not ready yet.')
    await expect(s.start(await s.quiz({}, { opens_at: at('2026-02-05 10:00') }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(s.start(await s.quiz({}, { closes_at: at('2026-02-03 10:00') }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  test('asks for the password, a few times at most', async () => {
    const quiz = await s.quiz({ password: await hash('Mars', 4) })
    await expect(s.start(quiz)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    for (let guess = 0; guess < 9; guess++) await expect(s.start(quiz, s.student, 'Venus')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    // Even the right one has to wait now.
    await expect(s.start(quiz, s.student, 'Mars')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await s.t.at('2026-02-04 10:02')
    const id = await s.start(quiz, s.student, 'Mars')
    // Going on needs no password.
    expect(await s.start(quiz)).toBe(id)
  })

  test('waits between attempts, and says so when the quiz closes first', async () => {
    const quiz = await s.quiz({ max_attempts: null, delay_first_seconds: 3600, delay_later_seconds: 7200 }, { closes_at: at('2026-02-04 12:30') })
    await s.finished(quiz)
    await expect(s.start(quiz)).rejects.toThrow(/You must wait until 4 Feb 2026, \d\d:00/)
    await s.t.at('2026-02-04 11:00')
    await s.finished(quiz)
    await expect(s.start(quiz)).rejects.toThrow('it closes before your waiting time is over')
  })

  test('can build on the last attempt', async () => {
    const quiz = await s.quiz({ max_attempts: null, builds_on_last: true })
    const first = await s.finished(quiz, s.student, { single_choice: { selected: ['a2'] }, short_answer: { text: 'Rome' } })
    const next = await s.start(quiz)
    expect((await s.answer(next, 'single_choice')).response).toMatchObject({ selected: ['a2'] })
    expect((await s.answer(next, 'short_answer')).points).toBeNull()
    expect((await s.answers(next)).map((one) => one.question)).toEqual((await s.answers(first)).map((one) => one.question))
  })

  test('random questions: none twice, no drafts, and first those a student has not had', async () => {
    const { make, db } = s.t
    const quiz = await s.quiz({ max_attempts: null }, {}, [])
    const category = await make.questionCategory({ course_id: s.course.id })
    const inside = await make.questionCategory({ course_id: s.course.id, parent_id: category.id })
    const ids: number[] = []
    for (const place of [category, category, inside, inside]) ids.push((await make.question('single_choice', {}, { category_id: place.id })).id)
    await make.question('single_choice', {}, { category_id: category.id, status: 'draft' })
    await make.question('description', {}, { category_id: category.id })
    for (let n = 0; n < 2; n++) await make.quizSlot({ activity_id: quiz.id, random_category_id: category.id, random_subcategories: true })

    const drawn = async () => (await s.answers(await s.finished(quiz, s.student, {}))).map((one) => one.question_id)
    const [first, second] = [await drawn(), await drawn()]
    expect([...first, ...second].toSorted((a, b) => a - b)).toEqual(ids)

    await db.updateTable('quiz_slots').set({ random_subcategories: false }).execute()
    expect((await drawn()).toSorted((a, b) => a - b)).toEqual(ids.slice(0, 2))
    await make.quizSlot({ activity_id: quiz.id, random_category_id: category.id, random_subcategories: false })
    await expect(s.start(quiz)).rejects.toThrow('This quiz is not ready yet.')
  })
})

describe('the end', () => {
  test('marks once, sends the score to the gradebook and completes the activity', async () => {
    const quiz = await s.quiz({}, { completion_rule: 'submitted' })
    const id = await s.start(quiz)
    await s.save(id, 'single_choice', right.single_choice)
    await s.save(id, 'multiple_choice', { selected: ['a1', 'a3'] })
    await s.save(id, 'numeric', { text: '3.15' })
    expect(await s.submit(id)).toEqual({ where: 'over', message: 'Your answers were submitted.', to: `/attempts/${id}/review` })
    expect((await s.submit(id)).message).toBe('This attempt has ended. The answers saved before then were submitted.')
    expect((await s.answers(id)).map((one) => [one.points, one.state])).toEqual([
      [1, 'correct'],
      [0, 'incorrect'],
      [0, 'unanswered'],
      [1, 'correct'],
    ])
    expect(await s.attempt(id)).toMatchObject({ status: 'graded', submitted_at: at('2026-02-04 10:00') })
    expect(await s.gradeOf(quiz)).toBe(50)
    expect(await s.completions(quiz)).toBe(1)
  })

  test('an answered essay waits and records nothing; an empty one is worth nothing', async () => {
    const quiz = await s.quiz({}, {}, ['single_choice', 'essay'])
    const id = await s.finished(quiz)
    expect((await s.attempt(id)).status).toBe('submitted')
    expect(await s.gradeOf(quiz)).toBeNull()
    const other = await s.t.make.student(s.course)
    expect((await s.attempt(await s.finished(quiz, other, { single_choice: right.single_choice }))).status).toBe('graded')
    expect(await s.gradeOf(quiz, other)).toBe(50)
  })

  test('is kept to the time: nothing is saved after it, and the job hands in what was saved', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10 })
    const id = await s.start(quiz)
    await s.save(id, 'single_choice', right.single_choice)
    await s.t.at('2026-02-04 10:10')
    await expect(s.save(id, 'numeric', right.numeric)).rejects.toThrow('This attempt has ended.')
    expect((await s.answer(id, 'numeric')).response).toBeNull()

    const later = await s.start(quiz, await s.t.make.student(s.course))
    await s.t.jobs.run('submit-expired-quiz-attempts')
    expect(await s.attempt(id)).toMatchObject({ status: 'graded', submitted_at: at('2026-02-04 10:10') })
    expect(await s.gradeOf(quiz)).toBe(25)
    expect((await s.attempt(later)).status).toBe('in_progress')
  })

  test('comes with the closing date of the quiz and the end of the course, also when those were set later', async () => {
    const [quiz, other] = [await s.quiz(), await s.quiz()]
    const [one, two] = [await s.start(quiz), await s.start(other)]
    await s.t.db
      .updateTable('activities')
      .set({ closes_at: at('2026-02-04 11:00') })
      .where('id', '=', quiz.id)
      .execute()
    await s.t.db
      .updateTable('courses')
      .set({ ends_at: at('2026-02-04 12:00') })
      .where('id', '=', s.course.id)
      .execute()
    await s.t.at('2026-02-04 11:01')
    expect(await expireOverdue(s.t.ctx)).toBe(1)
    expect((await s.attempt(one)).status).toBe('graded')
    await s.t.at('2026-02-04 12:01')
    expect(await expireOverdue({ ...s.t.ctx, memo: new Map() })).toBe(1)
    expect(await s.attempt(two)).toMatchObject({ status: 'graded', submitted_at: at('2026-02-04 12:00') })
  })

  test('an attempt of a deleted quiz waits until the quiz is back', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10 })
    const id = await s.start(quiz)
    await s.t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', quiz.id).execute()
    await s.t.at('2026-02-04 11:00')
    expect(await expireOverdue(s.t.ctx)).toBe(0)
    expect((await s.attempt(id)).status).toBe('in_progress')
  })

  test('with a grace period it can still be handed in, not changed; after that it does not count', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10, time_expiry_action: 'grace', grace_seconds: 300, max_attempts: null }, { completion_rule: 'submitted' })
    const id = await s.start(quiz)
    await s.save(id, 'single_choice', right.single_choice)
    await s.t.at('2026-02-04 10:12')
    await expect(s.save(id, 'numeric', right.numeric)).rejects.toThrow('This attempt has ended.')
    await expireOverdue(s.t.ctx)
    expect((await s.submit(id)).message).toBe('Your answers were submitted.')
    expect(await s.gradeOf(quiz)).toBe(25)

    const other = await s.t.make.student(s.course)
    const missed = await s.start(quiz, other)
    await s.t.at('2026-02-04 10:28')
    expect((await s.submit(missed, other)).message).toBe('Time ran out before you submitted, so this attempt does not count.')
    expect((await s.attempt(missed)).status).toBe('abandoned')
    expect([await s.gradeOf(quiz, other), await s.completions(quiz)]).toEqual([null, 1])
  })

  test('submitting and saving at the same moment never loses a saved answer', async () => {
    const quiz = await s.quiz()
    for (let round = 0; round < 5; round++) {
      const person = await s.t.make.student(s.course)
      const id = await s.start(quiz, person)
      const [saved] = await Promise.allSettled([s.save(id, 'single_choice', right.single_choice, person), s.submit(id, person), s.submit(id, person)])
      const { response, points } = await s.answer(id, 'single_choice')
      // Either it was in time and counts, or the page was told that it was not.
      expect([saved.status, response !== null, points]).toEqual(saved.status === 'fulfilled' ? ['fulfilled', true, 1] : ['rejected', false, 0])
    }
  })
})

describe('the score', () => {
  test.each([
    ['highest', 75],
    ['average', 50],
    ['first', 25],
    ['latest', 50],
  ])('%s: %i', async (grading_method, score) => {
    const quiz = await s.quiz({ max_attempts: null, grading_method })
    await s.finished(quiz, s.student, { single_choice: right.single_choice })
    await s.finished(quiz, s.student, { single_choice: right.single_choice, multiple_choice: right.multiple_choice, numeric: right.numeric })
    await s.finished(quiz, s.student, { single_choice: right.single_choice, numeric: right.numeric })
    expect(await s.gradeOf(quiz)).toBe(score)
  })

  test('is rounded only when it is recorded', async () => {
    const quiz = await s.quiz({}, {}, [])
    await s.t.make.questionIn(quiz, 'multiple_choice', { answer_key: { correct: ['a1', 'a2'], fractions: { a1: 33.33333, a2: 66.66667, a3: 0 } } })
    const { points } = await s.answer(await s.finished(quiz, s.student, { multiple_choice: { selected: ['a1'] } }), 'multiple_choice')
    expect(points).toBeCloseTo(1 / 3, 4)
    expect(await s.gradeOf(quiz)).toBe(33.33)
  })

  test('stays when a later attempt waits for a mark, and never replaces a grade typed by a person', async () => {
    const quiz = await s.quiz({ max_attempts: null, grading_method: 'latest' }, {}, ['single_choice', 'essay'])
    await s.finished(quiz, s.student, { single_choice: right.single_choice })
    await s.finished(quiz)
    expect(await s.gradeOf(quiz)).toBe(50)

    const ctx = await s.teacherCtx()
    await gradebook.record(ctx, await gradebook.itemFor(ctx, quiz), s.student.id, 88, { markerId: s.teacher.id, source: 'gradebook' })
    await s.finished(quiz, s.student, { single_choice: right.single_choice })
    expect(await s.gradeOf(quiz)).toBe(88)
  })

  test('marking again keeps the marks of a person', async () => {
    const quiz = await s.quiz({}, {}, ['single_choice', 'essay'])
    const id = await s.finished(quiz)
    const essay = await s.answer(id, 'essay')
    await s.t.as(s.teacher).quizzes.mark({ id, answerId: essay.id, points: '0.5', comment: 'Half way.' })
    expect(await s.gradeOf(quiz)).toBe(75)
    await grade(s.t.ctx, id)
    expect(await s.answer(id, 'essay')).toMatchObject({ points: 0.5, marked_by: s.teacher.id, feedback: 'Half way.', state: 'partial' })
  })

  test('two people who mark two attempts of a student at once do not miss each other', async () => {
    const quiz = await s.quiz({ max_attempts: null, grading_method: 'average' }, {}, ['essay'])
    const ids = [await s.finished(quiz), await s.finished(quiz)]
    await Promise.all(ids.map(async (id, index) => s.t.as(s.teacher).quizzes.mark({ id, answerId: (await s.answer(id, 'essay')).id, points: String(index), comment: '' })))
    expect(await s.gradeOf(quiz)).toBe(50)
  })
})

describe('own dates and limits', () => {
  test('a personal one wins from the group, and of groups the kindest counts', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10, max_attempts: 1 }, { closes_at: at('2026-02-04 11:00') })
    const groups = [await s.t.make.groupOf(s.course, [s.student]), await s.t.make.groupOf(s.course, [s.student])] as const
    await s.t.make.quizOverride({ activity_id: quiz.id, group_id: groups[0].id, time_limit_minutes: 20, max_attempts: 0 })
    await s.t.make.quizOverride({ activity_id: quiz.id, group_id: groups[1].id, time_limit_minutes: 40, closes_at: at('2026-02-04 13:00') })
    const id = await s.start(quiz)
    expect((await s.attempt(id)).expires_at).toEqual(at('2026-02-04 10:40'))
    await s.submit(id)
    // 0 is no limit, the kindest of all.
    await s.finished(quiz)

    await s.t.make.quizOverride({ activity_id: quiz.id, user_id: s.student.id, time_limit_minutes: 5 })
    expect((await s.attempt(await s.start(quiz))).expires_at).toEqual(at('2026-02-04 10:05'))
  })

  test('the due date of one group never comes after the closing date of the other', async () => {
    const quiz = await s.quiz({}, { due_at: at('2026-02-04 11:00'), closes_at: at('2026-02-04 12:00') })
    const group = await s.t.make.groupOf(s.course, [s.student])
    await s.t.make.quizOverride({ activity_id: quiz.id, group_id: group.id, due_at: at('2026-02-04 15:00') })
    expect((await s.t.as(s.student).quizzes.home({ activityId: quiz.id })).limits).toMatchObject({ due_at: at('2026-02-04 12:00') })
  })

  test('go when their group goes', async () => {
    const quiz = await s.quiz()
    const group = await s.t.make.groupOf(s.course, [s.student])
    await s.t.make.quizOverride({ activity_id: quiz.id, group_id: group.id, max_attempts: 5 })
    await deleteGroup(await s.teacherCtx(), group)
    expect((await sql`select 1 from quiz_overrides`.execute(s.t.db)).rows).toHaveLength(0)
  })
})
