import { beforeEach, expect, test } from 'vitest'
import type { Response } from '../../shared/questions.ts'
import { makeScene } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const api = () => s.t.as(s.teacher).quizzes
const answer = (given: Partial<Response>) => given as Response

test('marks the answers and leaves nothing behind', async () => {
  const quiz = await s.quiz({}, {}, ['single_choice', 'short_answer', 'numeric', 'essay'])
  const { key, questions, panel } = await api().previewStart({ activityId: quiz.id })
  expect(JSON.stringify([questions, panel])).not.toMatch(/Paris|3\.14|Mercury orbits|"correct":\[/)
  expect(questions.map((one) => [one.id, one.state])).toEqual([1, 2, 3, 4].map((place) => [place, 'unanswered']))

  const result = await api().previewFinish({ activityId: quiz.id, key, responses: { 1: answer({ selected: ['a1'] }), 3: answer({ text: '2' }) } })
  expect(result).toMatchObject({ earned: 1, possible: 4 })
  expect(result.questions.map((one) => [one.points, one.state])).toEqual([
    [1, 'correct'],
    [0, 'unanswered'],
    [0, 'incorrect'],
    [0, 'unanswered'],
  ])
  expect(result.questions[1]?.review).toMatchObject({ rightAnswer: 'Paris' })
  for (const table of ['quiz_attempts', 'grades'] as const) expect(await s.t.db.selectFrom(table).select('id').execute()).toEqual([])
})

test('can fill in every right answer', async () => {
  const quiz = await s.quiz({}, {}, ['description', 'single_choice', 'multiple_choice', 'matching', 'numeric'])
  const { key } = await api().previewStart({ activityId: quiz.id })
  const responses = await api().previewFill({ activityId: quiz.id, key })
  expect(await api().previewFinish({ activityId: quiz.id, key, responses })).toMatchObject({ earned: 4, possible: 4 })
})

test('an answer that cannot be read is an error at its question', async () => {
  const quiz = await s.quiz()
  const { key } = await api().previewStart({ activityId: quiz.id })
  await expect(api().previewFinish({ activityId: quiz.id, key, responses: { 4: answer({ text: 'three' }) } })).rejects.toMatchObject({
    cause: { fields: { 'responses.4': expect.any(String) } },
  })
})

test('an older preview asks to be loaded again', async () => {
  const [quiz, other] = [await s.quiz(), await s.quiz()]
  const { key } = await api().previewStart({ activityId: quiz.id })
  const newer = await api().previewStart({ activityId: quiz.id })
  await expect(api().previewFinish({ activityId: quiz.id, key, responses: {} })).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(api().previewFinish({ activityId: other.id, key: newer.key, responses: {} })).rejects.toMatchObject({ code: 'CONFLICT' })
})

test('without questions there is no preview', async () => {
  await expect(api().previewStart({ activityId: (await s.quiz({}, {}, [])).id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})
