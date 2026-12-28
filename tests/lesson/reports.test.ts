import { beforeEach, expect, test } from 'vitest'
import { newRow } from '../../shared/lesson.ts'
import { makeScene, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const lines = (body: string) =>
  body
    .replace(/^\ufeff/, '')
    .trim()
    .split('\n')

test('reports, and deleting an attempt', async () => {
  const activity = await s.lesson({}, { completion_rule: 'submitted' })
  await s.choice(activity, 'one', {}, { jump: 'next' })
  const other = await s.make.student(s.course)
  await s.t.at('2027-01-05 09:00')
  const p = await s.play(activity)
  await s.play(activity, other)
  await s.t.at('2027-01-05 09:01')
  await p.answer('r')
  await (await s.play(activity, other)).answer('w')
  // A preview is in no report.
  await (await s.play(activity, s.teacher)).answer('w')

  const teacher = s.t.as(s.teacher).lesson
  const at = { activityId: activity.id }
  const report = await teacher.attempts(at)
  expect(report).toMatchObject({ total: 2, mayDelete: true, summary: { count: 2, average: 50, highest: 100, lowest: 0, time: 60, longest: 60, shortest: 60 } })
  expect(report.students.map((one) => [one.name, one.attempts.map((attempt) => attempt.percent)]).sort()).toEqual(
    [
      [s.student.name, [100]],
      [other.name, [0]],
    ].sort(),
  )
  expect((await teacher.questions(at)).questions).toMatchObject([
    {
      title: 'one',
      tries: 2,
      right: 1,
      answers: [
        { text: 'Right one', count: 1 },
        { text: 'Wrong one', count: 1 },
      ],
    },
  ])

  const assistant = s.t.as(await s.make.assistant(s.course)).lesson
  expect(await assistant.attempts(at)).toMatchObject({ mayDelete: false })
  await expect(assistant.deleteAttempt(p.at)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await teacher.deleteAttempt(p.at)
  expect((await s.attempts(activity)).map((attempt) => attempt.user_id)).toEqual([other.id, s.teacher.id])
  expect([await s.grade(activity), await s.done(activity)]).toEqual([null, [other.id]])
  expect(await s.db.selectFrom('audit_events').select(['name', 'data']).where('name', '=', 'lesson.attempt_deleted').execute()).toMatchObject([
    { data: { student_id: s.student.id, percent: 100 } },
  ])
  await expect(teacher.deleteAttempt(p.at)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('answers given equally often stay in the order they came in', async () => {
  const activity = await s.lesson()
  const page = await s.page(activity, 'short_answer', 'Name a reef fish', [newRow({ text: 'cod', points: 1 })])
  const texts = Array.from({ length: 12 }, (_, i) => `Answer ${i + 1}.`)
  const attempt = await s.make.lessonAttempt({ activity_id: activity.id, user_id: s.student.id })
  for (const text of [...texts, 'Answer 12.']) {
    await s.make.lessonAnswer({ lesson_attempt_id: attempt.id, lesson_page_id: page, response: { ids: [], texts: [text] }, is_correct: false, points: 0, max_points: 1 })
  }
  const { questions } = await s.t.as(s.teacher).lesson.questions({ activityId: activity.id })
  expect(questions[0]?.answers.map((answer) => answer.text)).toEqual(['Answer 12.', ...texts.slice(0, 9)])
  expect(questions[0]?.tries).toBe(13)
})

test('reports can be taken out as CSV', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one', {}, { jump: 'next' })
  const formula = await s.make.student(s.course, { name: '=1+1' })
  await (await s.play(activity)).answer('r')
  await (await s.play(activity, formula)).answer('w')
  const url = `/activities/${activity.id}/lesson/reports/download`
  const file = (user: typeof formula, query = '') => s.t.http(user).get(url + query)

  const answer = await file(s.teacher)
  expect(answer.headers['content-disposition']).toContain('reefs-attempts.csv')
  const [head, ...rows] = lines(answer.body)
  expect(head).toBe('Name,Email,Attempt,Started,Finished,Minutes,"Score %"')
  expect(rows).toHaveLength(2)
  expect(rows.some((row) => row.startsWith(`'=1+1,${formula.email},1,`) && row.endsWith(',0'))).toBe(true)
  expect(rows.some((row) => row.startsWith(`"${s.student.name}"`) && row.endsWith(',100'))).toBe(true)

  const questions = await file(s.teacher, '?report=questions')
  expect(questions.headers['content-disposition']).toContain('reefs-questions.csv')
  expect(questions.body).toContain('one,2,1,"Right one (1)\nWrong one (1)"')
  expect((await s.db.selectFrom('audit_events').select('id').where('name', '=', 'lesson_report.downloaded').execute()).length).toBe(2)

  // An assistant with groups of their own gets only those students.
  const assistant = await s.make.assistant(s.course)
  await s.change(activity, { group_mode: 'separate' })
  const red = await s.make.groupOf(s.course, [assistant, s.student])
  const blue = await s.make.groupOf(s.course, [formula])
  const { body } = await file(assistant)
  expect(body).toContain(s.student.email)
  expect(body).not.toContain(formula.email)
  expect(lines((await file(assistant, `?group=${red.id}`)).body)).toHaveLength(2)
  expect((await file(assistant, `?group=${blue.id}`)).statusCode).toBe(404)
  expect((await file(assistant, '?group=nonsense')).statusCode).toBe(404)
  expect(lines((await file(s.teacher, `?group=${blue.id}`)).body)).toHaveLength(2)
})

test('people who left the course are in no list', async () => {
  const activity = await s.lesson()
  await s.page(activity, 'essay', 'Why?')
  await (await s.play(activity)).answer('Because')
  await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', s.student.id).execute()
  const teacher = s.t.as(s.teacher).lesson
  const at = { activityId: activity.id }
  expect([(await teacher.attempts(at)).total, (await teacher.questions(at)).questions[0]?.tries, (await teacher.essays(at)).total, (await teacher.home(at)).staff]).toEqual([
    0,
    0,
    0,
    { finished: 0, waiting: 0 },
  ])
})

test('an essay can still be marked after its page was deleted', async () => {
  const activity = await s.lesson()
  const essay = await s.page(activity, 'essay', 'Why?')
  await s.choice(activity, 'one')
  const p = await s.play(activity)
  await p.answer('Because')
  await p.answer('r')
  const teacher = s.t.as(s.teacher).lesson
  const at = { activityId: activity.id }
  await teacher.deletePage({ ...at, pageId: essay })

  const { essays } = await teacher.essays(at)
  expect(essays).toMatchObject([{ title: 'Why?', text: 'Because' }])
  await teacher.markEssay({ ...at, answerId: essays[0]!.id, points: 1, feedback: null })
  expect((await s.attempts(activity))[0]?.percent).toBe(100)
})
