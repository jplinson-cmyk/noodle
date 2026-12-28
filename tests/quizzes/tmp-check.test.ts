import { expect, test } from 'vitest'
import pg from 'pg'
import { attemptFilter } from '../../shared/quizzes.ts'
import { makeScene, right } from './scene.ts'

test('queries do not grow with the rows', { timeout: 300_000 }, async () => {
  const s = await makeScene()
  const quiz = await s.quiz({ max_attempts: null }, { group_mode: 'separate' }, ['single_choice', 'essay'])
  const assistant = await s.t.make.assistant(s.course)
  const members = [assistant]
  let count = 0
  const proto = pg.Client.prototype as any
  const query = proto.query
  proto.query = function (...given: any[]) {
    count++
    return query.apply(this, given)
  }
  const usual = { ...attemptFilter.parse({}), size: 100, activityId: quiz.id }
  const results: Record<string, number[]> = {}
  const run = async (name: string, work: () => Promise<unknown>) => {
    count = 0
    await work()
    results[name] ??= []
    results[name].push(count)
  }
  const attemptsOf: number[] = []
  const round = async (many: number) => {
    for (let i = 0; i < many; i++) {
      const person = await s.t.make.student(s.course)
      members.push(person)
      attemptsOf.push(await s.finished(quiz, person))
      attemptsOf.push(await s.finished(quiz, s.student))
      await s.t.make.quizOverride({ activity_id: quiz.id, user_id: person.id, time_limit_minutes: 5 })
    }
    await s.t.db.deleteFrom('group_members').execute()
    await s.t.db.deleteFrom('groups').execute()
    await s.t.make.groupOf(s.course, members)
    for (const [who, person] of [['teacher', s.teacher], ['assistant', assistant]] as const) {
      const api = s.t.as(person).quizzes
      await run(`${who} grades`, () => api.grades(usual))
      await run(`${who} responses`, () => api.responses({ ...usual, parts: ['response'] }))
      await run(`${who} statistics`, () => api.statistics({ activityId: quiz.id, group: null, from: 'all' }))
      await run(`${who} manual`, () => api.manual({ activityId: quiz.id, group: null }))
      await run(`${who} question`, () => api.manualQuestion({ activityId: quiz.id, group: null, slot: 2, which: 'all', size: 100, page: 1 }))
      await run(`${who} home`, () => api.home({ activityId: quiz.id }))
      await run(`${who} review`, () => api.review({ id: attemptsOf.at(-2) as number }))
    }
    await run('student home', () => s.t.as(s.student).quizzes.home({ activityId: quiz.id }))
    await run('overrides', () => s.t.as(s.teacher).quizzes.overrides({ activityId: quiz.id, kind: 'user' }))
    await run('dry run', () => s.t.as(s.teacher).quizzes.regrade({ activityId: quiz.id, attempts: null, group: null, save: false }))
  }
  await round(2)
  await round(8)
  proto.query = query
  expect(results).toEqual({})
})

