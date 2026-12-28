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
  console.log(JSON.stringify(results, null, 1))
})

test('a password and answers of the old program', async () => {
  const s = await makeScene()
  // password_hash('comet', PASSWORD_BCRYPT, ['cost' => 4])
  const { hashSync } = await import('bcryptjs')
  const quiz = await s.quiz({ password: hashSync('comet', 4).replace(/^\$2.\$/, '$2y$') }, {}, ['matching', 'single_choice', 'essay'])
  await expect(s.start(quiz, s.student, 'x')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  const id = await s.start(quiz, s.student, 'comet')
  await s.t.db.updateTable('quiz_answers').set({ response: '{"pairs":[]}' }).where('id', '=', (await s.answer(id, 'matching')).id).execute()
  await s.t.db.updateTable('quiz_answers').set({ response: '{"selected":[]}' }).where('id', '=', (await s.answer(id, 'single_choice')).id).execute()
  const page = await s.t.as(s.student).quizzes.attempt({ id, page: null })
  console.log(JSON.stringify(page).slice(0, 1500))
  await s.save(id, 'matching', right.matching)
  console.log(await s.submit(id))
})

test('a reset of very many attempts', { timeout: 300_000 }, async () => {
  const s = await makeScene()
  const quiz = await s.quiz()
  const { sql } = await import('kysely')
  await sql`insert into quiz_attempts (activity_id, user_id, number, status, behaviour, started_at, submitted_at, created_at, updated_at)
    select ${quiz.id}, ${s.student.id}, n, 'graded', 'deferred', now(), now(), now(), now() from generate_series(1, 32000) n`.execute(s.t.db)
  await sql`insert into quiz_attempts (activity_id, user_id, number, status, behaviour, started_at, submitted_at, created_at, updated_at)
    select ${quiz.id}, ${s.teacher.id}, n, 'graded', 'deferred', now(), now(), now(), now() from generate_series(1, 32000) n`.execute(s.t.db)
  await sql`insert into quiz_attempts (activity_id, user_id, number, status, behaviour, started_at, submitted_at, created_at, updated_at)
    select ${quiz.id}, ${(await s.t.make.student(s.course)).id}, n, 'graded', 'deferred', now(), now(), now(), now() from generate_series(1, 5000) n`.execute(s.t.db)
  const { quizType } = await import('../../server/modules/quizzes/type.ts')
  const started = Date.now()
  await quizType.reset?.(await s.teacherCtx(), quiz as never)
  console.log('reset', Date.now() - started)
  expect(await s.t.db.selectFrom('quiz_attempts').select('id').execute()).toHaveLength(0)
})
