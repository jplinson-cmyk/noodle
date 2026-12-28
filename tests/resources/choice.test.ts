import { beforeEach, expect, test } from 'vitest'
import { activityType } from '../../server/core/activities.ts'
import { duplicateActivity, hasWork } from '../../server/core/outline.ts'
import { resources } from '../../server/modules/resources/module.ts'
import { makeScene, type Scene, status, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

type Choice = { id: number }
type Person = Scene['student']
const defaults = {
  layout: 'vertical',
  allow_update: false,
  multiple: false,
  limit_answers: false,
  publish: 'never',
  show_names: false,
  show_unanswered: false,
  include_inactive: false,
}
/** options: text => limit. The course has separate groups, unless a test wants none. */
async function choice(settings = {}, activity = {}, options: Record<string, number> = { Coast: 0, Forest: 0, City: 0 }) {
  return s.add('choice', { ...defaults, ...settings, options: Object.entries(options).map(([text, max_answers]) => ({ id: null, text, max_answers })) }, activity)
}
const withoutGroups = () => s.t.db.updateTable('courses').set({ group_mode: 'none', group_mode_forced: false }).where('id', '=', s.course.id).execute()
const optionsOf = ({ id }: Choice) => s.t.db.selectFrom('choice_options').select(['id', 'text', 'max_answers']).where('activity_id', '=', id).orderBy('position').execute()
const option = async (activity: Choice, text: string) => (await optionsOf(activity)).find((one) => one.text === text)?.id ?? 0
const read = ({ id }: Choice, person: Person = s.student) => s.t.as(person).resources.choice({ activityId: id })
const pick = async (activity: Choice, person: Person, ...texts: string[]) =>
  s.t.as(person).resources.pick({ activityId: activity.id, picked: await Promise.all(texts.map((text) => option(activity, text))) })
const answers = async (activity: Choice, person?: Person) => {
  const all = await s.t.db
    .selectFrom('choice_answers')
    .innerJoin('choice_options', 'choice_options.id', 'choice_option_id')
    .select(['choice_answers.id', 'text', 'user_id'])
    .where('choice_answers.activity_id', '=', activity.id)
    .orderBy('position')
    .orderBy('choice_answers.id')
    .execute()
  return all.filter((answer) => !person || answer.user_id === person.id)
}
const picks = async (activity: Choice, person: Person) => (await answers(activity, person)).map((answer) => answer.text)
const finished = async () => (await s.t.db.selectFrom('activity_completions').select('user_id').orderBy('user_id').execute()).map((row) => row.user_id)
const set = (activity: Choice, settings: Record<string, unknown>) => s.t.db.updateTable('choices').set(settings).where('activity_id', '=', activity.id).execute()
const responses = ({ id }: Choice, person: Person = s.teacher, group: number | null = null) => s.t.as(person).resources.responses({ activityId: id, group })

test('a teacher writes the options', async () => {
  const row = { id: null, text: '', max_answers: 0 }
  await expect(s.add('choice', { ...defaults, options: [row, row] })).rejects.toMatchObject(wrong({ 'settings.options': 'Write at least one option.' }))
  await expect(s.add('choice', { ...defaults, publish: 'nonsense', options: [{ ...row, text: 'x', max_answers: -1 }] })).rejects.toMatchObject({
    cause: { fields: { 'settings.publish': expect.any(String), 'settings.options.0.max_answers': expect.any(String) } },
  })
  expect(await s.t.db.selectFrom('activities').select('id').execute()).toEqual([])

  const activity = await s.add('choice', {
    ...defaults,
    publish: 'always',
    limit_answers: true,
    options: [{ ...row, text: ' Coast ' }, row, { ...row, text: 'Forest', max_answers: 2 }],
  })
  expect(await optionsOf(activity)).toMatchObject([
    { text: 'Coast', max_answers: 0 },
    { text: 'Forest', max_answers: 2 },
  ])
  const { values } = await s.t.as(s.teacher).content.editForm({ activityId: activity.id })
  expect(values.settings).toMatchObject({ publish: 'always', limit_answers: true, multiple: false })
})

test('editing keeps the answers, and a chosen option cannot go', async () => {
  const [activity, other] = [await choice(), await choice({}, {}, { Elsewhere: 0 })]
  await pick(activity, s.student, 'Coast')
  const [coast, forest, city] = await optionsOf(activity)
  const [foreign] = await optionsOf(other)
  const change = (...options: unknown[]) => s.t.as(s.teacher).content.change({ activityId: activity.id, ...s.form({ ...defaults, options }) })

  await expect(change({ ...coast, text: '' }, forest)).rejects.toMatchObject({ cause: { fields: { 'settings.options': expect.stringContaining('Coast') } } })
  expect(await optionsOf(activity)).toHaveLength(3)
  await change({ ...coast, text: 'Seaside' }, { ...forest, text: '' }, city, { ...foreign, text: 'Taken over' })
  expect((await optionsOf(activity)).map((one) => one.text)).toEqual(['Seaside', 'City', 'Taken over'])
  expect(await picks(activity, s.student)).toEqual(['Seaside'])
  expect(await optionsOf(other)).toEqual([foreign])
})

test('a student answers once', async () => {
  const activity = await choice({}, { completion_rule: 'submitted' })
  await expect(pick(activity, s.student)).rejects.toMatchObject({ cause: { fields: { picked: expect.any(String) } } })
  await pick(activity, s.student, 'Coast')
  expect(await read(activity)).toMatchObject({ picked: [await option(activity, 'Coast')], canAnswer: false, learner: true, responses: null, results: null })
  await expect(pick(activity, s.student, 'City')).rejects.toMatchObject({ cause: { fields: { picked: expect.any(String) } } })
  await expect(s.t.as(s.student).resources.removePick({ activityId: activity.id })).rejects.toMatchObject(status('FORBIDDEN'))
  expect(await picks(activity, s.student)).toEqual(['Coast'])
  expect(await finished()).toEqual([s.student.id])
})

test('an answer can be changed and taken back when that is allowed', async () => {
  const activity = await choice({ allow_update: true }, { completion_rule: 'submitted' })
  await pick(activity, s.student, 'Coast')
  await pick(activity, s.student, 'City')
  expect(await picks(activity, s.student)).toEqual(['City'])
  expect((await read(activity)).canAnswer).toBe(true)
  await s.t.as(s.student).resources.removePick({ activityId: activity.id })
  expect([await answers(activity), await finished()]).toEqual([[], []])
})

test('several options only when that is allowed, and only those of this choice', async () => {
  const [one, many] = [await choice(), await choice({ multiple: true })]
  await expect(pick(one, s.student, 'Coast', 'City')).rejects.toMatchObject({ cause: { fields: { picked: expect.any(String) } } })
  const foreign = [await option(many, 'Coast')]
  await expect(s.t.as(s.student).resources.pick({ activityId: one.id, picked: foreign })).rejects.toMatchObject({ cause: { fields: { picked: expect.any(String) } } })
  expect(await answers(one)).toEqual([])
  await pick(many, s.student, 'Coast', 'City')
  expect(await picks(many, s.student)).toEqual(['Coast', 'City'])
})

test('a full option cannot be taken, but stays with those who have it', async () => {
  await withoutGroups()
  const activity = await choice({ limit_answers: true, allow_update: true }, {}, { Coast: 1, City: 0 })
  const isFull = async (person: Person) => (await read(activity, person)).options.map((one) => one.isFull)
  await pick(activity, s.student, 'Coast')
  await pick(activity, s.student, 'Coast')
  expect(await isFull(s.student)).toEqual([false, false])
  expect(await isFull(s.otherStudent)).toEqual([true, false])
  await pick(activity, s.otherStudent, 'City')
  await expect(pick(activity, s.otherStudent, 'Coast')).rejects.toMatchObject({ cause: { fields: { picked: expect.stringContaining('full') } } })
  expect(await picks(activity, s.otherStudent), 'the old answer stays').toEqual(['City'])
  await set(activity, { limit_answers: false })
  await pick(activity, s.otherStudent, 'Coast')
})

test('only one of two people gets the last place', async () => {
  await withoutGroups()
  const activity = await choice({ limit_answers: true }, {}, { Coast: 1 })
  const both = await Promise.allSettled([pick(activity, s.student, 'Coast'), pick(activity, s.otherStudent, 'Coast')])
  expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await answers(activity)).toHaveLength(1)
})

test('a limit counts for each group on its own', async () => {
  await withoutGroups()
  const activity = await choice({ limit_answers: true }, { group_mode: 'visible' }, { Coast: 1, City: 0 })
  const [first, second, third, both, none] = await Promise.all(Array.from({ length: 5 }, () => s.t.make.student(s.course)))
  if (!first || !second || !third || !both || !none) throw new Error('no students')
  const red = await s.t.make.groupOf(s.course, [first, second, both], { name: 'Red' })
  await s.t.make.groupOf(s.course, [third, both], { name: 'Blue' })
  await pick(activity, first, 'Coast')
  for (const person of [second, both, none]) await expect(pick(activity, person, 'Coast')).rejects.toMatchObject({ cause: { fields: { picked: expect.stringContaining('full') } } })
  await pick(activity, third, 'Coast')
  expect((await answers(activity)).map((answer) => answer.user_id)).toEqual([first.id, third.id])

  // Everyone together says nothing about the limit of a group.
  expect((await responses(activity)).options[0]).toMatchObject({ most: null, answers: [{}, {}] })
  expect((await responses(activity, s.teacher, red.id)).options[0]).toMatchObject({ most: 1, answers: [{}] })
})

test('nobody answers a closed choice, or without being a student', async () => {
  const [closed, open] = [await choice({}, { closes_at: '2026-01-01T09:00' }), await choice()]
  expect(await read(closed)).toMatchObject({ canAnswer: false, picked: [], learner: true })
  const members = { student: 403, otherStudent: 403, assistant: 403, teacher: 403, manager: 403, administrator: 403 } as const
  const ask = async (activity: Choice) => {
    const picked = [await option(activity, 'Coast')]
    return (api: ReturnType<typeof s.t.as>) => api.resources.pick({ activityId: activity.id, picked })
  }
  await s.expectRights(await ask(closed), { guest: 'login', stranger: 404, ...members })
  await s.expectRights(await ask(open), { guest: 'login', stranger: 404, ...members, student: 'ok', otherStudent: 'ok' })
  await s.expectRights((api) => api.resources.removePick({ activityId: closed.id }), { guest: 'login', stranger: 404, ...members })
  await s.t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', open.id).execute()
  await expect(pick(open, s.student, 'Coast')).rejects.toMatchObject(status('NOT_FOUND'))
})

test('results follow the setting', async () => {
  await withoutGroups()
  const activity = await choice()
  await pick(activity, s.student, 'Coast')
  const people = async (person: Person) => (await read(activity, person)).results?.people ?? null
  for (const [publish, forAnswered, forWaiting] of [
    ['never', null, null],
    ['answered', 1, null],
    ['closed', null, null],
    ['always', 1, 1],
  ] as const) {
    await set(activity, { publish })
    expect([publish, await people(s.student), await people(s.otherStudent)]).toEqual([publish, forAnswered, forWaiting])
  }
  await set(activity, { publish: 'closed' })
  expect((await read(activity, s.otherStudent)).waitsForClose).toBe(true)
  const past = new Date(Date.now() - 60_000)
  await s.t.db.updateTable('activities').set({ closes_at: past }).where('id', '=', activity.id).execute()
  expect((await read(activity, s.otherStudent)).results).toEqual({
    people: 1,
    rows: ['Coast', 'Forest', 'City'].map((text) => ({ id: expect.any(Number), text, count: text === 'Coast' ? 1 : 0, percent: text === 'Coast' ? 100 : 0, names: null })),
    waiting: null,
  })
  // The end of the course closes everything in it.
  await s.t.db.updateTable('activities').set({ closes_at: null }).where('id', '=', activity.id).execute()
  await s.t.db.updateTable('courses').set({ ends_at: past }).where('id', '=', s.course.id).execute()
  expect(await people(s.otherStudent)).toBe(1)
})

test('names reach students only when they are published', async () => {
  await withoutGroups()
  const activity = await choice({ publish: 'always', show_unanswered: true })
  await pick(activity, s.student, 'Coast')
  const seen = await read(activity, s.otherStudent)
  expect(seen.results?.waiting).toEqual({ count: 1, names: null })
  expect(JSON.stringify(seen)).not.toMatch(/Stella|Otto/)
  await set(activity, { show_names: true })
  expect((await read(activity, s.otherStudent)).results).toMatchObject({ rows: [{ names: ['Stella Student'] }, {}, {}], waiting: { names: ['Otto Otherstudent'] } })
})

test('with separate groups people see only the results of their own', async () => {
  const activity = await choice({ publish: 'always', show_names: true, show_unanswered: true })
  const quiet = await s.t.make.student(s.course, { name: 'Quiet' })
  await s.t.make.groupMember({ group_id: s.otherGroup.id, user_id: quiet.id })
  await pick(activity, s.student, 'Coast')
  await pick(activity, s.otherStudent, 'City')
  expect((await read(activity)).results).toMatchObject({ people: 1, waiting: { count: 0, names: [] } })
  expect(JSON.stringify(await read(activity))).not.toMatch(/Otto|Quiet/)

  const names = async (person: Person, group: number | null = null) => (await responses(activity, person, group)).options.flatMap((one) => one.answers.map((answer) => answer.name))
  expect(await names(s.assistant)).toEqual(['Stella Student'])
  expect(await responses(activity, s.assistant)).toMatchObject({ people: 1, waiting: [], canChange: false, menu: { mode: 'separate', everyone: false } })
  expect(await names(s.teacher)).toEqual(['Stella Student', 'Otto Otherstudent'])
  expect(await responses(activity, s.teacher, s.otherGroup.id)).toMatchObject({ people: 1, waiting: ['Quiet'], group: s.otherGroup.id, menu: { everyone: true } })
  // A group that they cannot choose is no choice, and shows nothing more.
  expect(await names(s.assistant, s.otherGroup.id)).toEqual(['Stella Student'])

  const csv = (person: Person, group: number | string) => s.t.http(person).get(`/activities/${activity.id}/choice-responses/export?group=${group}`)
  for (const group of [s.otherGroup.id, 'x']) expect((await csv(s.assistant, group)).statusCode).toBe(404)
  expect((await csv(s.teacher, s.otherGroup.id)).body).not.toContain(s.student.email)
})

test('people who left the course count only when the choice says so', async () => {
  await withoutGroups()
  const activity = await choice({ publish: 'always' })
  await pick(activity, s.student, 'Coast')
  await s.t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', s.student.id).execute()
  expect((await read(activity, s.otherStudent)).results?.people).toBe(0)
  await set(activity, { include_inactive: true })
  expect((await read(activity, s.otherStudent)).results?.people).toBe(1)
})

test('only staff read who picked what, and only teachers change it', async () => {
  const activity = await choice()
  const activityId = activity.id
  await pick(activity, s.student, 'Coast')
  const staff = { teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const readers = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 'ok', ...staff } as const
  await s.expectRights((api) => api.resources.choice({ activityId }), { ...readers, student: 'ok', otherStudent: 'ok' })
  await s.expectRights((api) => api.resources.responses({ activityId, group: null }), readers)
  await s.expectRights((_, person) => s.t.http(person).get(`/activities/${activityId}/choice-responses/export`), readers)
  const writers = { ...readers, assistant: 403 } as const
  const [mine] = await answers(activity)
  const to = await option(activity, 'City')
  await s.expectRights((api) => api.resources.moveResponses({ activityId, answers: [mine?.id ?? 0], to }), writers)
  await s.expectRights((api) => api.resources.deleteResponses({ activityId, answers: [mine?.id ?? 0] }), writers)

  const page = await s.add('link', { url: 'https://example.com', display: 'auto' })
  await expect(responses(page)).rejects.toMatchObject(status('NOT_FOUND'))
  expect((await s.t.http(s.teacher).get(`/activities/${page.id}/choice-responses/export`)).statusCode).toBe(404)
})

test('teachers delete responses of this choice only', async () => {
  const [activity, other] = [await choice({}, { completion_rule: 'submitted' }), await choice()]
  await pick(activity, s.student, 'Coast')
  await pick(activity, s.otherStudent, 'Coast')
  await pick(other, s.student, 'Coast')
  const ids = [...(await answers(activity, s.student)), ...(await answers(other))].map((answer) => answer.id)
  await s.t.as(s.teacher).resources.deleteResponses({ activityId: activity.id, answers: ids })
  expect((await answers(activity)).map((answer) => answer.user_id)).toEqual([s.otherStudent.id])
  expect(await answers(other)).toHaveLength(1)
  expect(await finished()).toEqual([s.otherStudent.id])
})

test('teachers move responses to another option, all or none', async () => {
  await withoutGroups()
  const activity = await choice({ multiple: true, limit_answers: true }, {}, { Coast: 0, City: 2, Forest: 1 })
  const other = await choice()
  const [both, moved, kept] = [s.student, s.otherStudent, await s.t.make.student(s.course)]
  await pick(activity, both, 'Coast', 'City')
  await pick(activity, moved, 'Coast')
  await pick(activity, kept, 'Coast')
  await pick(other, moved, 'Coast')
  const ids = [...(await answers(activity, both)), ...(await answers(activity, moved)), ...(await answers(other))].map((answer) => answer.id)
  const move = (to: number) => s.t.as(s.teacher).resources.moveResponses({ activityId: activity.id, answers: ids, to })

  await expect(move(await option(other, 'City'))).rejects.toMatchObject(status('NOT_FOUND'))
  await expect(move(await option(activity, 'Forest'))).rejects.toMatchObject(wrong({ to: '"Forest" has too few places left. Nobody was moved.' }))
  expect([await picks(activity, both), await picks(activity, moved)]).toEqual([['Coast', 'City'], ['Coast']])

  await move(await option(activity, 'City'))
  expect([await picks(activity, both), await picks(activity, moved), await picks(activity, kept)]).toEqual([['City'], ['City'], ['Coast']])
  expect(await picks(other, moved)).toEqual(['Coast'])
})

test('somebody with several of the chosen answers has the new one once', async () => {
  const activity = await choice({ multiple: true })
  await pick(activity, s.student, 'Coast', 'City')
  await s.t.as(s.teacher).resources.moveResponses({
    activityId: activity.id,
    answers: (await answers(activity)).map((answer) => answer.id),
    to: await option(activity, 'Forest'),
  })
  expect(await picks(activity, s.student)).toEqual(['Forest'])
})

test('the download is safe for spreadsheets', async () => {
  const activity = await choice({ multiple: true }, { title: 'Where shall we go?' }, { '=1+1': 0, Coast: 0 })
  const sum = await s.t.make.student(s.course, { name: '@SUM(A1)', email: 'mia@example.test' })
  await s.t.at('2026-01-05 09:07')
  await pick(activity, s.student, 'Coast', '=1+1')
  await pick(activity, sum, '=1+1')
  const answer = await s.t.http(s.teacher).get(`/activities/${activity.id}/choice-responses/export`)
  expect(answer.headers['content-disposition']).toContain('where-shall-we-go-responses.csv')
  expect(answer.body).toContain('2026-01-05 09:07')
  expect(answer.body).toContain("'@SUM(A1),mia@example.test,'=1+1,")
  expect(answer.body.trim().split(/\r?\n/)).toHaveLength(4)
  expect(await s.t.db.selectFrom('audit_events').select(['subject_id', 'course_id']).where('name', '=', 'choice_responses.downloaded').execute()).toEqual([
    { subject_id: activity.id, course_id: s.course.id },
  ])
})

test('a copy has the options but no answers, and a reset clears them', async () => {
  const activity = await choice({ multiple: true, show_names: true }, {}, { Coast: 3, City: 0 })
  await pick(activity, s.student, 'Coast')
  const ctx = await s.t.ctxOf(s.teacher)
  const copy = await duplicateActivity(ctx, activity)
  expect((await optionsOf(copy)).map(({ text, max_answers }) => [text, max_answers])).toEqual([
    ['Coast', 3],
    ['City', 0],
  ])
  const { values } = await s.t.as(s.teacher).content.editForm({ activityId: copy.id })
  expect(values.settings).toMatchObject({ multiple: true, show_names: true })
  expect([await hasWork(ctx, activity), await hasWork(ctx, copy)]).toEqual([true, false])
  await activityType('choice').reset?.(ctx, activity)
  expect(await hasWork(ctx, activity)).toBe(false)
  // Without its settings, such as after a restore that lost them, it can still be opened and copied.
  const lost = await s.t.make.activity({ type: 'choice', course_id: s.course.id, section_id: s.section.id })
  expect(await read(await duplicateActivity(ctx, lost), s.teacher)).toMatchObject({ options: [], results: null })
})

test('people find their answers in the copy of their data', async () => {
  const activity = await choice({}, { title: 'Where to?' })
  await pick(activity, s.student, 'Coast')
  await pick(activity, s.otherStudent, 'City')
  const own = JSON.stringify(await resources.ownData?.(s.t.ctx, s.student.id))
  expect(own).toContain('Coast')
  expect(own).not.toContain('City')
})
