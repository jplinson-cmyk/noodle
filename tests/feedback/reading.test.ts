import type { PluginTransformQueryArgs } from 'kysely'
import { beforeEach, expect, test } from 'vitest'
import { systemContext } from '../../server/core/context.ts'
import { ownData } from '../../server/modules/feedback/responses.ts'
import { feedbackRouter } from '../../server/modules/feedback/router.ts'
import { makeScene, paces, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

test('the analysis counts and averages', async () => {
  const activity = await s.survey({ is_anonymous: false })
  const at = { activityId: activity.id }
  const pace = await s.rated(activity)
  const several = await s.item(activity, 'choice', { options: { style: 'checkbox', choices: paces.map(({ id, text }) => ({ id, text })) } })
  const text = await s.item(activity, 'short_text', { options: { max_length: 50 } })
  const number = await s.item(activity, 'numeric')
  await s.item(activity, 'label')
  await s.answer(activity, await s.member('Bo'), { [pace]: 'a', [several]: ['a', 'b'], [text]: 'Slow down', [number]: '10' })
  await s.answer(activity, await s.member('Cy'), { [pace]: 'b', [several]: ['a'], [number]: '2.5' })
  await s.answer(activity, s.student, { [pace]: 'b', [text]: '=1+1' })

  const teacher = s.t.as(s.teacher).feedback
  const found = await teacher.analysis(at)
  expect(found).toMatchObject({ staff: true, closed: false, numbered: true, count: 3 })
  const [first, second, third, fourth] = found.questions
  expect(first).toEqual({
    ...{ id: pace, prompt: 'How was the pace?', several: false, answered: 3, average: 7 / 3, texts: [] },
    choices: [
      { id: 'a', text: '(1) Too slow', count: 1, percent: 100 / 3 },
      { id: 'b', text: '(3) Just right', count: 2, percent: 200 / 3 },
    ],
  })
  // Of the two people who answered, both picked the first.
  expect(second).toMatchObject({
    ...{ several: true, answered: 2, average: null },
    choices: [
      { text: 'Too slow', count: 2, percent: 100 },
      { text: 'Just right', count: 1, percent: 50 },
    ],
  })
  // In an order that says nothing about who came first.
  expect(third).toMatchObject({ answered: 2, average: null, choices: [], texts: ['=1+1', 'Slow down'] })
  expect(fourth).toMatchObject({ answered: 2, average: 6.25, texts: ['2.5', '10'] })
  expect(found.questions).toHaveLength(4)

  // Students only when it is switched on, and only after they answered.
  const student = s.t.as(s.student).feedback
  await expect(student.analysis(at)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await s.edit(activity, { shows_analysis: true })
  expect(await student.analysis(at)).toMatchObject({ staff: false, count: 3, groups: [] })
  await expect(s.t.as(await s.member('Di')).feedback.analysis(at)).rejects.toMatchObject({ code: 'FORBIDDEN' })

  const file = await s.t.http(s.teacher).get(`/activities/${activity.id}/feedback/export`)
  expect([file.statusCode, file.headers['content-type'], file.headers['content-disposition']]).toEqual([
    200,
    'text/csv; charset=utf-8',
    expect.stringContaining('how-is-it-going-responses.csv'),
  ])
  const lines = file.body.trimEnd().split('\n')
  expect(lines[0]).toBe('\ufeffName,Date,"How was the pace?","A choice question","A short_text question","A numeric question"')
  expect(lines).toHaveLength(4)
  expect(lines.find((line) => line.includes('Ada First'))).toMatch(/,"Just right",,'=1\+1,$/)
  expect(lines.find((line) => line.startsWith('Bo'))).toMatch(/,"Too slow","Too slow, Just right","Slow down",10$/)
  expect(await s.db.selectFrom('audit_events').select('user_id').where('name', '=', 'feedback_responses.downloaded').execute()).toEqual([{ user_id: s.teacher.id }])
})

test('a deleted question goes from the analysis, the table and the file', async () => {
  const activity = await s.survey()
  const at = { activityId: activity.id }
  const [pace, text] = [await s.rated(activity), await s.item(activity, 'short_text', { label: 'Word' })]
  await s.answer(activity, s.student, { [pace]: 'a', [text]: 'Stars' })
  const teacher = s.t.as(s.teacher).feedback
  await teacher.deleteItem({ ...at, itemId: pace })
  expect((await teacher.analysis(at)).questions.map(({ id }) => id)).toEqual([text])
  expect(await teacher.responses(at)).toMatchObject({ heads: [{ id: text, title: 'Word' }], rows: [{ texts: ['Stars'] }] })
  expect((await s.t.http(s.teacher).get(`/activities/${activity.id}/feedback/export`)).body).toBe('\ufeffName,Date,Word\n"Anonymous entry (1)",,Stars\n')
})

test('a teacher reads and deletes one response, and the student may answer again', async () => {
  const activity = await s.survey({ is_anonymous: false }, { completion_rule: 'submitted' })
  const at = { activityId: activity.id }
  const pace = await s.rated(activity)
  const waiting = await s.member('Bo Later')
  const { number } = await s.answer(activity, s.student, { [pace]: 'b' })
  const teacher = s.t.as(s.teacher).feedback

  expect(await teacher.response({ ...at, number })).toMatchObject({
    ...{ name: 'Ada First', date: expect.any(Date), before: null, after: null, staysAnswered: false, mayDelete: true },
    answers: [{ id: pace, prompt: 'How was the pace?', text: 'Just right' }],
  })
  expect((await teacher.responses(at)).rows.map(({ name }) => name)).toEqual(['Ada First'])
  expect(await teacher.waiting(at)).toEqual({ perPage: 30, total: 1, rows: [{ id: waiting.id, name: 'Bo Later', picture: null }] })
  await expect(teacher.response({ ...at, number: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' })

  const assistant = s.t.as(await s.make.assistant(s.course)).feedback
  expect(await assistant.response({ ...at, number })).toMatchObject({ mayDelete: false })
  await expect(assistant.deleteResponse({ ...at, number })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await teacher.deleteResponse({ ...at, number })
  await expect(teacher.deleteResponse({ ...at, number })).rejects.toMatchObject({ code: 'NOT_FOUND' })

  const tables = ['feedback_responses', 'feedback_answers', 'feedback_respondents', 'activity_completions'] as const
  const rows = await Promise.all(tables.map((table) => s.db.selectFrom(table).selectAll().execute()))
  expect(rows.map((all) => all.length)).toEqual([0, 0, 0, 0])
  const log = await s.db.selectFrom('audit_events').select(['user_id', 'data']).where('name', '=', 'feedback.response_deleted').execute()
  expect(log).toEqual([{ user_id: s.teacher.id, data: { number } }])
  expect(await s.t.as(s.student).feedback.home(at)).toMatchObject({ answered: false, mayAnswer: true })
})

test('somebody with another response left has still answered', async () => {
  const activity = await s.survey({ is_anonymous: false, allows_many: true }, { completion_rule: 'submitted' })
  const at = { activityId: activity.id }
  const pace = await s.rated(activity)
  const { number } = await s.answer(activity, s.student, { [pace]: 'a' })
  await s.answer(activity, s.student, { [pace]: 'b' })
  await s.t.as(s.teacher).feedback.deleteResponse({ ...at, number })
  expect(await s.t.as(s.student).feedback.home(at)).toMatchObject({ answered: true })
  expect(await s.db.selectFrom('activity_completions').selectAll().execute()).toHaveLength(1)
})

test('after the last anonymous response is deleted everybody may answer again', async () => {
  const activity = await s.survey({}, { completion_rule: 'submitted' })
  const at = { activityId: activity.id }
  const pace = await s.rated(activity)
  const [one, two] = [await s.answer(activity, s.student, { [pace]: 'a' }), await s.answer(activity, await s.member('Bo'), { [pace]: 'a' })]
  const teacher = s.t.as(s.teacher).feedback
  const answered = async () => (await s.t.as(s.student).feedback.home(at)).answered

  // Whose it was nobody knows, and the teacher is told so.
  expect((await teacher.response({ ...at, number: one.number })).staysAnswered).toBe(true)
  await teacher.deleteResponse({ ...at, number: one.number })
  expect([await answered(), (await s.type.submitters(s.t.ctx, activity)).length]).toEqual([true, 2])
  expect((await teacher.response({ ...at, number: two.number })).staysAnswered).toBe(false)
  await teacher.deleteResponse({ ...at, number: two.number })
  expect([await answered(), await s.type.submitters(s.t.ctx, activity)]).toEqual([false, []])
  expect(await s.db.selectFrom('activity_completions').selectAll().execute()).toEqual([])
})

test('an anonymous entry has the same name in the table, on its page and in the file', async () => {
  const activity = await s.survey({ allows_many: true })
  const at = { activityId: activity.id }
  const word = await s.item(activity, 'short_text')
  for (let i = 0; i < 32; i++) {
    const { id } = await s.make.feedbackResponse({ activity_id: activity.id, number: 5000 - i })
    await s.make.feedbackAnswer({ feedback_response_id: id, feedback_item_id: word, value: `word ${i}` })
  }
  const teacher = s.t.as(s.teacher).feedback
  const second = await teacher.responses({ ...at, page: 2 })
  expect([second.total, second.rows.map(({ name, texts }) => [name, texts[0]])]).toEqual([
    32,
    [
      ['Anonymous entry (31)', 'word 1'],
      ['Anonymous entry (32)', 'word 0'],
    ],
  ])
  const number = second.rows[0]?.number as number
  expect(await teacher.response({ ...at, number })).toMatchObject({ name: 'Anonymous entry (31)', before: number - 1, after: number + 1 })
  expect((await s.t.http(s.teacher).get(`/activities/${activity.id}/feedback/export`)).body).toContain('"Anonymous entry (31)",,"word 1"')
})

test('with separate groups an assistant reads the named answers of the own group, and no anonymous ones', async () => {
  const assistant = await s.make.assistant(s.course)
  const other = await s.member('Bo Other')
  const red = await s.make.groupOf(s.course, [assistant, s.student], { name: 'Red' })
  const blue = await s.make.groupOf(s.course, [other], { name: 'Blue' })

  for (const [is_anonymous, reached] of [
    [true, 0],
    [false, 1],
  ] as const) {
    const activity = await s.survey({ is_anonymous }, { group_mode: 'separate' })
    const at = { activityId: activity.id }
    const pace = await s.rated(activity)
    await s.answer(activity, s.student, { [pace]: 'a' })
    const theirs = await s.answer(activity, other, { [pace]: 'b' })

    for (const [user, count] of [
      [assistant, reached],
      [s.teacher, 2],
    ] as const) {
      const api = s.t.as(user).feedback
      const closed = count === 0
      expect((await api.home(at)).staff).toEqual({ responses: count, closed })
      expect(await api.analysis(at)).toMatchObject({ count, closed })
      expect(await api.responses(at)).toMatchObject({ total: count, closed })
      const { body } = await s.t.http(user).get(`/activities/${activity.id}/feedback/export`)
      expect(body.trim().split('\n')).toHaveLength(count + 1)
    }
    await expect(s.t.as(assistant).feedback.response({ ...at, number: theirs.number })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const { analysis } = s.t.as(s.teacher).feedback
    const names = (await analysis(at)).groups.map(({ name }) => name)
    // Without names a group cannot be chosen, so asking for one changes nothing.
    expect([names, (await analysis({ ...at, group: blue.id })).count]).toEqual(is_anonymous ? [[], 2] : [['Blue', 'Red'], 1])
    if (is_anonymous) continue
    expect((await s.t.as(assistant).feedback.analysis(at)).groups).toEqual([{ id: red.id, name: 'Red' }])
    await expect(s.t.as(assistant).feedback.analysis({ ...at, group: blue.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await s.t.as(assistant).feedback.waiting(at)).rows).toEqual([])
  }
})

test('the table takes no query for each row', async () => {
  const activity = await s.survey({ is_anonymous: false })
  const pace = await s.rated(activity)
  const count = async () => {
    let queries = 0
    const transformQuery = ({ node }: PluginTransformQueryArgs) => {
      queries++
      return node
    }
    const db = s.db.withPlugin({ transformQuery, transformResult: async ({ result }) => result })
    const api = feedbackRouter.createCaller({ ...(await s.t.ctxOf(s.teacher)), db, memo: new Map() } as never)
    for (const read of [api.responses, api.analysis, api.waiting]) await read({ activityId: activity.id })
    return queries
  }
  await s.answer(activity, await s.member('One'), { [pace]: 'a' })
  const few = await count()
  for (let i = 0; i < 8; i++) await s.answer(activity, await s.member(`Member ${i}`), { [pace]: 'b' })
  expect(few).toBeGreaterThan(3)
  expect(await count()).toBeLessThanOrEqual(few)
})

test('the copy of the own data has what somebody answered under their own name', async () => {
  const named = await s.survey({ is_anonymous: false })
  const [pace, text] = [await s.rated(named), await s.item(named, 'short_text')]
  await s.answer(named, s.student, { [pace]: 'b' })
  await s.answer(named, await s.member('Bo'), { [text]: 'Not mine' })
  const secret = await s.survey()
  await s.answer(secret, s.student, { [await s.rated(secret)]: 'a' })
  // Also what the teacher took out of the survey later: the answer is still kept.
  await s.t.as(s.teacher).feedback.deleteItem({ activityId: named.id, itemId: pace })

  expect(await ownData(systemContext(s.db), s.student.id)).toEqual({
    feedback_answers: [
      {
        feedback: 'How is it going?',
        submitted_at: expect.any(Date),
        answers: [
          { question: 'How was the pace?', answer: 'Just right' },
          { question: 'A short_text question', answer: null },
        ],
      },
    ],
  })
})
