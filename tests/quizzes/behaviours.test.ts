import { beforeEach, describe, expect, test } from 'vitest'
import { stampOf } from '../../server/modules/quizzes/answers.ts'
import { makeScene, showing } from './scene.ts'

/** One question with a penalty of 10% and two hints, while the attempt is open. a1 is right. */

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})

const everything = ['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall']

async function take(behaviour: string, during: string[] = everything) {
  const quiz = await s.quiz({ behaviour, review: { ...showing(...everything), during: showing(...during).during } }, {}, [])
  const kind = 'multiple_choice'
  await s.t.make.questionIn(quiz, kind, {
    type: kind,
    general_feedback: 'EXPLANATION-SECRET',
    content: { options: ['Mercury', 'Venus', 'Mars'].map((text, index) => ({ id: `a${index + 1}`, text })), shuffle: false, numbering: 'abc' },
    answer_key: {
      correct: ['a1'],
      penalty: 10,
      feedback: { a2: 'KEY-FEEDBACK' },
      hints: [
        { text: 'FIRST-HINT', clear: false, count: false },
        { text: 'SECOND-HINT', clear: true, count: true },
      ],
    },
  })
  const id = await s.start(quiz)
  const { id: answerId } = await s.answer(id, kind)
  const api = s.t.as(s.student).quizzes
  const now = () => s.answer(id, kind)
  return {
    id,
    answerId,
    api,
    now,
    choose: (choice: string) => s.save(id, kind, { selected: [choice] }),
    check: async () => api.check({ id, answerId, stamp: stampOf((await now()).response) }),
    tryAgain: () => api.tryAgain({ id, answerId }),
    async page() {
      const page = await api.attempt({ id, page: null })
      if (page.where !== 'open') throw new Error('The attempt is over.')
      return { ...page, question: page.questions[0] as (typeof page.questions)[number], text: JSON.stringify(page) }
    },
    submit: () => s.submit(id),
  }
}

test('deferred feedback has no check', async () => {
  const quiz = await take('deferred')
  await quiz.choose('a1')
  expect((await quiz.page()).question.canCheck).toBe(false)
  await expect(quiz.check()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await quiz.now()).state).toBeNull()
})

describe('immediate feedback', () => {
  test('locks the question after one check', async () => {
    const quiz = await take('immediate')
    await expect(quiz.check()).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await quiz.choose('a2')
    expect((await quiz.page()).text).not.toContain('SECRET')
    await quiz.check()
    const { question } = await quiz.page()
    expect(question).toMatchObject({ state: 'incorrect', points: 0, canCheck: false, review: { feedback: ['KEY-FEEDBACK', 'EXPLANATION-SECRET'], correct: { a2: false } } })
    await expect(quiz.choose('a1')).rejects.toThrow('This question is finished.')
    await quiz.submit()
    expect((await quiz.now()).points).toBe(0)
  })

  test('shows what the first column of the grid allows, and sends nothing else', async () => {
    const quiz = await take('immediate', ['attempt'])
    await quiz.choose('a2')
    await quiz.check()
    const { question, text } = await quiz.page()
    expect(question).toMatchObject({ state: 'answered', points: null, review: { correct: null, feedback: [], rightAnswer: '' } })
    expect(text).not.toMatch(/KEY-FEEDBACK|SECRET|HINT/)
  })

  test('leaves an essay alone', async () => {
    const quiz = await s.quiz({ behaviour: 'immediate' }, {}, ['essay'])
    const id = await s.start(quiz)
    await s.save(id, 'essay', { text: 'My words' })
    const { id: answerId, response } = await s.answer(id, 'essay')
    await expect(s.t.as(s.student).quizzes.check({ id, answerId, stamp: stampOf(response) })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('adaptive', () => {
  test('keeps the best try after penalties, and the same answer again costs nothing', async () => {
    const quiz = await take('adaptive')
    await quiz.choose('a2')
    await quiz.check()
    await quiz.check()
    expect((await quiz.page()).question).toMatchObject({ state: 'incorrect', checked: { feedback: ['KEY-FEEDBACK'] }, canCheck: true, review: null })
    await quiz.choose('a3')
    // Not checked yet, so nothing is told about it.
    expect((await quiz.page()).question).toMatchObject({ state: 'answered', checked: null })
    await quiz.check()
    await quiz.choose('a1')
    await quiz.check()
    expect((await quiz.page()).question).toMatchObject({ state: 'correct', points: 0.8 })
    expect((await quiz.now()).tries).toHaveLength(3)
    await quiz.submit()
    expect((await quiz.now()).points).toBe(0.8)
  })

  test('without penalties the last answer counts in full, also when it was not checked', async () => {
    const quiz = await take('adaptive_no_penalty')
    await quiz.choose('a2')
    await quiz.check()
    await quiz.choose('a1')
    await quiz.submit()
    expect((await quiz.now()).points).toBe(1)
  })
})

describe('interactive with several tries', () => {
  test('gives a hint after each wrong try, and is locked until "Try again"', async () => {
    const quiz = await take('interactive')
    expect((await quiz.page()).text).not.toContain('HINT')
    await quiz.choose('a2')
    await quiz.check()
    const first = await quiz.page()
    expect(first.question).toMatchObject({ state: 'hint', hint: { text: 'FIRST-HINT', triesLeft: 2, right: null, feedback: ['KEY-FEEDBACK'] } })
    expect(first.text).not.toContain('SECOND-HINT')
    await expect(quiz.choose('a1')).rejects.toThrow('This question is finished.')

    await quiz.tryAgain()
    expect((await quiz.page()).question).toMatchObject({ hint: null, triesLeft: 2, response: { selected: ['a2'] } })
    await quiz.choose('a3')
    await quiz.check()
    expect((await quiz.page()).question.hint).toMatchObject({ text: 'SECOND-HINT', triesLeft: 1, right: 0 })
    // This hint clears what is wrong.
    await quiz.tryAgain()
    expect((await quiz.now()).response).toBeNull()
    await quiz.choose('a1')
    await quiz.check()
    expect((await quiz.page()).question).toMatchObject({ state: 'correct', hint: null, points: 0.8 })
    await quiz.submit()
    // Right in the end, though it earns less.
    expect(await quiz.now()).toMatchObject({ points: 0.8, state: 'correct' })
  })

  test('ends with the last try', async () => {
    const quiz = await take('interactive')
    for (const choice of ['a2', 'a3', 'a2']) {
      if ((await quiz.now()).state === 'hint') await quiz.tryAgain()
      await quiz.choose(choice)
      await quiz.check()
    }
    expect((await quiz.now()).state).toBe('incorrect')
    await expect(quiz.tryAgain()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

test('a check of an answer that another window has changed is refused', async () => {
  const quiz = await take('immediate')
  await quiz.choose('a2')
  const seen = stampOf((await quiz.now()).response)
  await quiz.choose('a1')
  await expect(quiz.api.check({ id: quiz.id, answerId: quiz.answerId, stamp: seen })).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await quiz.now()).state).toBeNull()
})
