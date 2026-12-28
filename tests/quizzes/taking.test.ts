import { hash } from 'bcryptjs'
import { beforeEach, describe, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import { stampOf } from '../../server/modules/quizzes/answers.ts'
import { makeScene, right, showing } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const at = (moment: string) => new Date(`${moment.replace(' ', 'T')}Z`)
const api = () => s.t.as(s.student).quizzes

async function open(id: number, page: number | null = null) {
  const view = await api().attempt({ id, page })
  if (view.where !== 'open') throw new Error('The attempt is over.')
  return view
}
/** What only the key and the explanations hold. */
const secrets = /Paris|3\.14|Mercury orbits|The Moon is a satellite|answer_key|"correct":\[/

/** Four pages with a question each. */
async function paged(settings: Parameters<typeof s.quiz>[0] = {}) {
  const quiz = await s.quiz(settings, {}, [])
  for (const [index, kind] of (['single_choice', 'multiple_choice', 'short_answer', 'numeric'] as const).entries()) await s.t.make.questionIn(quiz, kind, {}, { page: index + 1 })
  return quiz
}

describe('the page of an attempt', () => {
  test('has the questions and the saved answers, and never the key', async () => {
    const id = await s.start(await s.quiz({}, {}, ['description', 'single_choice', 'short_answer', 'numeric']))
    await s.save(id, 'single_choice', { selected: ['a2'] })
    const page = await open(id)
    expect(page.questions.map((one) => [one.number, one.state])).toEqual([
      ['i', 'information'],
      ['1', 'answered'],
      ['2', 'unanswered'],
      ['3', 'unanswered'],
    ])
    expect(page.questions[1]).toMatchObject({ response: { selected: ['a2'] }, review: null, points: null })
    expect(JSON.stringify([page, await api().summary({ id }), await api().home({ activityId: page.activity.id })])).not.toMatch(secrets)
  })

  test('looks the same whichever answer is right', async () => {
    const shapes: string[] = []
    for (const correct of ['a1', 'a3']) {
      const quiz = await s.quiz({}, {}, [])
      const options = ['Mercury', 'Venus', 'Mars'].map((text, index) => ({ id: `a${index + 1}`, text }))
      await s.t.make.questionIn(quiz, 'single_choice', { content: { options, shuffle: false, numbering: 'abc' }, answer_key: { correct: [correct], feedback: { a1: 'x' } } })
      shapes.push(JSON.stringify((await open(await s.start(quiz))).questions.map(({ id: _, ...rest }) => rest)))
    }
    expect(shapes[0]).toBe(shapes[1])
  })

  test('has a countdown in the last day, and before that the date', async () => {
    const quiz = await s.quiz({}, { closes_at: at('2026-02-05 10:30') })
    const id = await s.start(quiz)
    expect((await open(id)).clock).toEqual({ endsAt: at('2026-02-05 10:30'), secondsLeft: null })
    await s.t.at('2026-02-04 11:30')
    // Two seconds early, so that the last words arrive in time.
    expect((await open(id)).clock).toEqual({ endsAt: null, secondsLeft: 23 * 3600 - 2 })
  })

  test('has the name and the picture of the student when the quiz says so', async () => {
    expect((await open(await s.start(await s.quiz({ show_user_picture: 'none' })))).person).toBeNull()
    expect((await open(await s.start(await s.quiz({ show_user_picture: 'large' })))).person).toMatchObject({ name: 'Ada Lovelace', size: 100 })
  })

  test('remembers where the student was', async () => {
    const id = await s.start(await paged())
    await open(id, 3)
    expect(await open(id)).toMatchObject({ page: 3, pages: 4, questions: [{ number: '3' }] })
    expect((await open(id, 99)).page).toBe(4)
  })
})

describe('saving', () => {
  test('keeps each answer, and an emptied one is not answered', async () => {
    const id = await s.start(await s.quiz())
    await s.save(id, 'short_answer', { text: ' Paris ' })
    await s.save(id, 'multiple_choice', { selected: ['a2', 'a1'] })
    expect((await s.answer(id, 'short_answer')).response).toEqual({ text: 'Paris' })
    await s.save(id, 'short_answer', { text: '' })
    await s.save(id, 'multiple_choice', null)
    expect((await open(id)).questions.map((one) => one.state)).toEqual(['unanswered', 'unanswered', 'unanswered', 'unanswered'])
  })

  test('an answer that cannot be saved leaves the last good one', async () => {
    const id = await s.start(await s.quiz())
    await s.save(id, 'numeric', { text: '3' })
    await expect(s.save(id, 'numeric', { text: 'x'.repeat(100_000) })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await s.answer(id, 'numeric')).response).toEqual({ text: '3' })
    // Choices nobody offered are dropped.
    await s.save(id, 'single_choice', { selected: ['made-up'] })
    expect((await s.answer(id, 'single_choice')).response).toBeNull()
  })

  test('two windows: the second is told, and nothing is overwritten', async () => {
    const id = await s.start(await s.quiz())
    const { id: answerId } = await s.answer(id, 'short_answer')
    const save = (text: string, stamp: string) => api().save({ id, answerId, response: { text }, stamp })

    const { stamp } = await save('Paris', '')
    await expect(save('Rome', '')).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await s.answer(id, 'short_answer')).response).toEqual({ text: 'Paris' })
    // A window that lost the answer to its request sends the same again.
    expect(await save('Paris', '')).toEqual({ stamp })
    await save('Rome', stamp)
    expect((await s.answer(id, 'short_answer')).response).toEqual({ text: 'Rome' })
  })

  test('two windows at the same moment: one wins and the other hears it', async () => {
    const id = await s.start(await s.quiz())
    const { id: answerId } = await s.answer(id, 'short_answer')
    const results = await Promise.allSettled(['Paris', 'Rome', 'Oslo'].map((text) => api().save({ id, answerId, response: { text }, stamp: '' })))
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
  })

  test('an answer of another attempt is not there', async () => {
    const quiz = await s.quiz({ max_attempts: null })
    const [first, other] = [await s.finished(quiz), await s.start(quiz, await s.t.make.student(s.course))]
    const mine = await s.start(quiz)
    for (const from of [first, other]) {
      const { id: answerId, response } = await s.answer(from, 'short_answer')
      await expect(api().save({ id: mine, answerId, response: { text: 'Rome' }, stamp: stampOf(response) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
  })

  test('a finished attempt does not change', async () => {
    const id = await s.finished(await s.quiz())
    await expect(s.save(id, 'short_answer', { text: 'Rome' })).rejects.toThrow('This attempt has ended.')
    expect((await s.answer(id, 'short_answer')).response).toEqual({ text: 'Paris' })
  })

  test('flags a question', async () => {
    const id = await s.start(await s.quiz())
    const { id: answerId } = await s.answer(id, 'numeric')
    await api().flag({ id, answerId, flagged: true })
    expect((await open(id)).panel.map((one) => one.flagged)).toEqual([false, false, false, true])
  })
})

describe('without a way back', () => {
  test('the pages come one after the other, and what is behind can no longer change', async () => {
    const id = await s.start(await paged({ navigation: 'sequential' }))
    await s.save(id, 'single_choice', { selected: ['a1'] })
    expect((await open(id, 3)).page).toBe(1)
    // The next page is not open yet.
    await expect(s.save(id, 'multiple_choice', right.multiple_choice)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await api().next({ id, from: 1 })
    // Another window that still shows page 1 does not skip one.
    await api().next({ id, from: 1 })
    expect(await open(id, 1)).toMatchObject({ page: 2, sequential: true })
    await expect(s.save(id, 'single_choice', { selected: ['a2'] })).rejects.toThrow('You have left this page.')
    for (const from of [2, 3, 4]) await api().next({ id, from })
    expect((await open(id)).page).toBe(4)
  })
})

describe('time is up', () => {
  test('the timer of the page hands in, but only when the time is really up', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10 })
    const id = await s.start(quiz)
    await s.save(id, 'single_choice', right.single_choice)
    expect(await api().timeUp({ id })).toEqual({ where: 'open' })
    await s.t.at('2026-02-04 10:09:58')
    expect(await api().timeUp({ id })).toEqual({ where: 'over', message: 'Time is up. Your saved answers were submitted.', to: `/attempts/${id}/review` })
    expect(await s.gradeOf(quiz)).toBe(25)
  })

  test('opening the attempt later hands in what was saved', async () => {
    const id = await s.start(await s.quiz({ time_limit_minutes: 10 }))
    await s.t.at('2026-02-04 10:20')
    expect(await api().attempt({ id, page: 1 })).toMatchObject({ where: 'over', message: 'Time is up. Your saved answers were submitted.' })
    expect(await api().summary({ id })).toMatchObject({ where: 'over', message: 'This attempt has ended. The answers saved before then were submitted.' })
  })

  test('in the grace period there is only the summary', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10, time_expiry_action: 'grace', grace_seconds: 600 })
    const id = await s.start(quiz)
    await s.t.at('2026-02-04 10:12')
    expect(await api().timeUp({ id })).toEqual({ where: 'summary' })
    expect(await api().attempt({ id, page: 1 })).toEqual({ where: 'summary' })
    expect(await api().summary({ id })).toMatchObject({ where: 'open', lateUntil: at('2026-02-04 10:20'), clock: { endsAt: null, secondsLeft: null } })
    expect((await api().home({ activityId: quiz.id })).running).toMatchObject({ late: true, until: at('2026-02-04 10:20') })
  })

  test('without the review the student goes back to the quiz', async () => {
    const quiz = await s.quiz({ review: showing('marks') })
    expect((await s.submit(await s.start(quiz))).to).toBe(`/activities/${quiz.id}`)
  })
})

describe('the page of the quiz', () => {
  const home = (quiz: { id: number }, person = s.student) => s.t.as(person).quizzes.home({ activityId: quiz.id })

  test('says the rules first, then where the student was', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 30, max_attempts: 3 })
    expect(await home(quiz)).toMatchObject({
      staff: null,
      canTake: true,
      running: null,
      refusal: null,
      limits: { attempts: 3, minutes: 30, password: false },
      method: 'highest',
      attempts: [],
      grade: null,
    })
    const id = await s.start(quiz)
    expect((await home(quiz)).running).toEqual({ id, late: false, until: at('2026-02-04 10:30') })
  })

  test('hands in an attempt whose time is up', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10 })
    await s.start(quiz)
    await s.t.at('2026-02-04 10:11')
    expect(await home(quiz)).toMatchObject({ running: null, refusal: 'No more attempts are allowed.', attempts: [{ marks: { earned: 0, possible: 4, grade: 0 } }] })
  })

  test('lists past attempts, and hides marks that are not released', async () => {
    const quiz = await s.quiz({ max_attempts: 3 }, {}, ['single_choice', 'essay'])
    await s.submit(await s.start(quiz))
    const second = await s.finished(quiz)
    await s.finished(quiz, await s.t.make.student(s.course))
    expect(await home(quiz)).toMatchObject({
      grade: 0,
      attempts: [
        { id: second, number: 2, status: 'submitted', marks: null, canReview: true },
        { number: 1, status: 'graded', marks: { earned: 0, possible: 2 } },
      ],
    })
    await s.t.db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', quiz.id).execute()
    expect(await home(quiz)).toMatchObject({ grade: null, showsMarks: false, attempts: [{ marks: null, canReview: false }, { marks: null }] })
  })

  test('a grade hidden from one student hides the marks and the review from them only', async () => {
    const quiz = await s.quiz()
    const id = await s.finished(quiz)
    const other = await s.t.make.student(s.course)
    const theirs = await s.finished(quiz, other)
    await s.t.db.updateTable('grades').set({ is_hidden: true }).where('user_id', '=', s.student.id).execute()
    expect(await home(quiz)).toMatchObject({ grade: null, attempts: [{ marks: null, canReview: false }] })
    await expect(api().review({ id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await s.t.as(other).quizzes.review({ id: theirs })).result).toMatchObject({ earned: 4, possible: 4, grade: 100 })
    expect((await s.t.as(s.teacher).quizzes.review({ id })).result).toMatchObject({ earned: 4 })
  })

  test('the final grade follows the grading method and brings its feedback', async () => {
    const quiz = await s.quiz({ max_attempts: null, grading_method: 'average' })
    await s.t.make.quizFeedbackBand({ activity_id: quiz.id, min_percent: 75, text: 'WELL-DONE' })
    await s.t.make.quizFeedbackBand({ activity_id: quiz.id, min_percent: 0, text: 'HALF-WAY' })
    await s.finished(quiz)
    await s.submit(await s.start(quiz))
    expect(await home(quiz)).toMatchObject({ grade: 50, maximum: 100, overall: 'HALF-WAY' })
  })

  test('an attempt that ran out gives no grade', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 5, time_expiry_action: 'abandon', max_attempts: 2 })
    await s.start(quiz)
    await s.t.at('2026-02-04 10:06')
    expect(await home(quiz)).toMatchObject({ grade: null, refusal: null, attempts: [{ status: 'abandoned', marks: null, canReview: true }] })
  })

  test('says when it opens or has closed, and whether the student is late', async () => {
    const closed = await s.quiz({}, { closes_at: at('2026-02-04 09:00') })
    expect(await home(closed)).toMatchObject({ canTake: false, closed: at('2026-02-04 09:00') })
    const quiz = await s.quiz({}, { due_at: at('2026-02-03 10:00'), closes_at: at('2026-02-05 10:00') })
    expect(await home(quiz)).toMatchObject({ canTake: true, overdue: at('2026-02-03 10:00'), limits: { due_at: null, closes_at: null } })
    await s.t.make.quizOverride({ activity_id: quiz.id, user_id: s.student.id, due_at: at('2026-02-04 11:00') })
    expect(await home(quiz)).toMatchObject({ overdue: null, limits: { due_at: at('2026-02-04 11:00') } })
    const later = await s.quiz({}, { opens_at: at('2026-02-05 10:00') })
    expect(await home(later)).toMatchObject({ canTake: false, opensLater: at('2026-02-05 10:00') })
  })

  test('tells staff what is wrong, how many attempts there are and that a check shows nothing', async () => {
    const quiz = await s.quiz({ behaviour: 'immediate', password: await hash('x', 4) })
    await s.start(quiz, s.student, 'x')
    expect(await home(quiz, s.teacher)).toMatchObject({ canTake: false, staff: { problem: null, silentCheck: true, attempts: 1 }, limits: { password: true } })
    expect((await home(quiz)).staff).toBeNull()
    expect((await home(await s.quiz({}, {}, []), s.teacher)).staff?.problem).toBe('This quiz has no questions yet.')
    await expect(s.start(quiz, s.teacher)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('the review', () => {
  test('shows the answers with what is right, and the comments', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 60 }, {}, ['single_choice', 'short_answer', 'essay'])
    const id = await s.start(quiz)
    await s.save(id, 'single_choice', { selected: ['a2'] })
    await s.save(id, 'essay', right.essay)
    await s.t.at('2026-02-04 10:05')
    await s.submit(id)
    const essay = await s.answer(id, 'essay')
    await s.t.as(s.teacher).quizzes.mark({ id, answerId: essay.id, points: '', comment: 'Good start.' })
    const review = await api().review({ id })
    expect(review).toMatchObject({ student: null, canMark: false, status: 'submitted', waits: true, result: null, overLimit: false })
    expect(review.questions.map((one) => [one.state, one.points, one.comment])).toEqual([
      ['incorrect', 0, null],
      ['unanswered', 0, null],
      ['needs_marking', null, 'Good start.'],
    ])
    expect(review.questions[1]?.review).toMatchObject({ blank: true, rightAnswer: 'Paris' })
  })

  test.each([
    ['attempt', { points: null, correct: null, answer: '', general: false, overall: null }],
    ['marks', { points: 1, correct: null, answer: '', general: false, overall: null }],
    ['general', { points: null, correct: null, answer: '', general: true, overall: null }],
    ['answer', { points: null, correct: null, answer: 'Paris', general: false, overall: null }],
    ['overall', { points: null, correct: null, answer: '', general: false, overall: 'WELL-DONE' }],
  ])('each part of the grid shows only its own part: %s', async (part, expected) => {
    const quiz = await s.quiz({ review: showing('attempt', part) }, {}, [])
    await s.t.make.questionIn(quiz, 'short_answer', { general_feedback: 'EXPLANATION-SECRET' })
    await s.t.make.quizFeedbackBand({ activity_id: quiz.id, min_percent: 50, text: 'WELL-DONE' })
    const page = await api().review({ id: await s.finished(quiz) })
    const [question] = page.questions
    expect({
      points: question?.points,
      correct: question?.review.correct,
      answer: question?.review.rightAnswer,
      general: JSON.stringify(page).includes('EXPLANATION-SECRET'),
      overall: page.overall,
    }).toEqual(expected)
    expect(page.result === null).toBe(part !== 'marks')
  })

  test('follows the time: not while the attempt is open, and after closing when the grid says so', async () => {
    const quiz = await s.quiz({ review: { ...showing('attempt', 'answer'), immediately: showing().open, open: showing().open } }, { closes_at: at('2026-02-04 11:00') })
    const id = await s.start(quiz)
    await expect(api().review({ id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await s.submit(id)
    await expect(api().review({ id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await s.t.at('2026-02-04 11:01')
    expect((await api().review({ id })).questions).toHaveLength(4)
  })

  test('hands in an attempt whose time is up', async () => {
    const id = await s.start(await s.quiz({ time_limit_minutes: 10 }))
    await s.t.at('2026-02-04 10:11')
    expect((await api().review({ id })).result).toMatchObject({ earned: 0, possible: 4 })
  })

  test('staff mark there: a wrong mark is refused, and an emptied one goes back to the automatic mark', async () => {
    const quiz = await s.quiz({}, {}, ['single_choice', 'essay'])
    const id = await s.finished(quiz)
    const [essay, single] = [await s.answer(id, 'essay'), await s.answer(id, 'single_choice')]
    const mark = (answerId: number, points: string, comment = '') => s.t.as(s.teacher).quizzes.mark({ id, answerId, points, comment })
    for (const wrong of ['2', '-1', 'x', '0.555']) await expect(mark(essay.id, wrong)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await mark(essay.id, '0.5', 'Half of it is right.')
    expect((await s.t.as(s.teacher).quizzes.review({ id })).questions[1]).toMatchObject({ points: 0.5, comment: 'Half of it is right.', state: 'partial' })
    expect(await s.gradeOf(quiz)).toBe(75)
    await mark(single.id, '0')
    expect(await s.gradeOf(quiz)).toBe(25)
    await mark(single.id, '')
    expect(await s.gradeOf(quiz)).toBe(75)
    await expect(mark(essay.id, '')).rejects.toMatchObject({ code: 'BAD_REQUEST' })

    // An answer of another attempt is not in this one.
    const other = await s.answer(await s.finished(quiz, await s.t.make.student(s.course)), 'essay')
    await expect(mark(other.id, '1')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('staff who mark the same answer there do not overwrite each other unseen', async () => {
    const id = await s.finished(await s.quiz())
    const { id: answerId } = await s.answer(id, 'single_choice')
    const seen = { points: '1', comment: '' }
    await s.t.as(await s.t.make.teacher(s.course)).quizzes.mark({ id, answerId, points: '0.5', comment: 'Half.', was: seen })
    // They only add a comment, and the mark they send along is the old one.
    const save = (was: typeof seen | null) => s.t.as(s.teacher).quizzes.mark({ id, answerId, points: '1', comment: 'Good.', was })
    await expect(save(seen)).rejects.toMatchObject({ cause: { fields: { points: expect.stringContaining('Someone else marked this') } } })
    expect(await s.answer(id, 'single_choice')).toMatchObject({ points: 0.5, feedback: 'Half.' })
    await save(null)
    expect(await s.answer(id, 'single_choice')).toMatchObject({ points: 1, feedback: 'Good.' })
  })

  test('an attempt that does not count has no grade and takes no marks', async () => {
    const id = await s.start(await s.quiz({ time_limit_minutes: 10, time_expiry_action: 'abandon' }))
    await s.save(id, 'single_choice', right.single_choice)
    await s.t.at('2026-02-04 10:11')
    expect(await s.t.as(s.teacher).quizzes.review({ id })).toMatchObject({ status: 'abandoned', result: null, canMark: false, student: 'Ada Lovelace' })
    const { id: answerId } = await s.answer(id, 'single_choice')
    await expect(s.t.as(s.teacher).quizzes.mark({ id, answerId, points: '1', comment: '' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  test('a grade typed in the gradebook does not change what the attempt earned', async () => {
    const quiz = await s.quiz()
    const id = await s.finished(quiz)
    const ctx = await s.teacherCtx()
    await gradebook.record(ctx, await gradebook.itemFor(ctx, quiz), s.student.id, 10, { markerId: s.teacher.id, source: 'gradebook' })
    expect((await api().review({ id })).result?.grade).toBe(100)
  })
})
