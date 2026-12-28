import { beforeEach, expect, test } from 'vitest'
import { record as did, evaluateAll } from '../../server/core/completion.ts'
import { itemFor, record, updateItem } from '../../server/core/gradebook.ts'
import { startSwitch } from '../../server/rights/index.ts'
import type { Given, Row } from '../kit/index.ts'
import { forbidden, inDays, makeScene, queriesOf, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const task = (given: Given<'activities'> = {}) => s.t.make.page({ course_id: s.courseId, completion_rule: 'manual', ...given })
const finished = async (person = s.student) => (await s.enrolmentOf(person))?.completed_at ?? null
type Form = Awaited<ReturnType<ReturnType<Scene['t']['as']>['courses']['completion']>>['values']
const settings = (person = s.teacher) => s.t.as(person).courses.completion({ courseId: s.courseId })
const save = async (changes: Partial<Form>) => s.t.as(s.teacher).courses.saveCompletion({ courseId: s.courseId, ...(await settings()).values, ...changes })
const criteria = (parts: object) => s.change({ completion_criteria: { match: 'all', ...parts } })
const report = (changes: object = {}, person: Row<'users'> = s.teacher) =>
  s.t.as(person).courses.completionReport({ courseId: s.courseId, search: '', order: 'name', page: 1, ...changes })
const csv = async (person: Row<'users'>) => (await s.t.http(person).get(`/courses/${s.courseId}/reports/completion/export`)).body

test('a teacher sets the conditions, and the students are checked at once', async () => {
  const { t, student } = s
  const [one, two] = [await task(), await task()]
  await did(t.ctx, one, student.id, 'manual')
  expect(await finished()).toBeNull()
  expect(await save({ activityIds: [one.id, two.id], activityMatch: 'any' })).toEqual({ changed: true })
  await t.jobs.all()
  expect((await s.read()).completion_criteria).toEqual({ match: 'all', activities: { match: 'any', ids: [one.id, two.id] } })
  expect(await finished()).not.toBeNull()
  expect(await s.log()).toContain('course.updated')
  expect(await settings()).toMatchObject({ finished: 1, isOn: true, dropped: false, values: { activityIds: [one.id, two.id], activityMatch: 'any' } })
  // Saving the same again changes nothing, and nobody is checked.
  expect(await save({})).toEqual({ changed: false })
  expect(await t.jobs.all()).toEqual([])
})

test('what is in a subsection is listed after its section', async () => {
  const { t, courseId } = s
  const week = await t.make.section({ course_id: courseId, title: 'Week one', position: 1 })
  await task({ title: 'Outside', section_id: week.id })
  const holder = await t.make.activity({ course_id: courseId, type: 'subsection', title: 'Extra practice', section_id: week.id })
  const inner = await t.db.selectFrom('sections').select('id').where('parent_activity_id', '=', holder.id).executeTakeFirstOrThrow()
  await task({ title: 'Inside', section_id: inner.id })
  await t.make.page({ course_id: courseId, section_id: week.id, title: 'Not tracked' })
  const { sections } = await settings()
  expect(sections.map((section) => section.activities.map((activity) => activity.label))).toEqual([['Outside'], ['Inside']])
  expect(sections[0]?.title).toBe('Week one')
  expect(sections[1]?.title).toContain('Extra practice')
})

test('an activity of another course, or one that is not tracked, is no condition', async () => {
  const foreign = await s.t.make.page({ completion_rule: 'manual' })
  const untracked = await task({ completion_rule: 'none' })
  for (const { id } of [foreign, untracked]) await expect(save({ activityIds: [id] })).rejects.toMatchObject(wrong({ activityIds: expect.any(String) }))
  expect((await s.read()).completion_criteria).toBeNull()
})

test('what is switched on needs a value, and the date is in the zone of the teacher', async () => {
  const { t, teacher } = s
  const field = (...names: string[]) => ({ cause: { issues: names.map((name) => expect.objectContaining({ path: [name] })) } })
  await expect(save({ dateOn: true, gradeOn: true })).rejects.toMatchObject(field('date', 'grade'))
  await expect(save({ gradeOn: true, grade: 101 })).rejects.toMatchObject(field('grade'))
  await t.db.updateTable('users').set({ timezone: 'Africa/Johannesburg' }).where('id', '=', teacher.id).execute()
  await save({ dateOn: true, date: '2030-01-01T09:00', gradeOn: true, grade: 60, self: true, match: 'any' })
  expect((await s.read()).completion_criteria).toEqual({ match: 'any', date: '2030-01-01T07:00:00Z', grade: 60, self: true })
  expect((await settings()).values).toMatchObject({ dateOn: true, date: '2030-01-01T09:00', gradeOn: true, grade: 60, self: true })
  // Without any, all activities with completion tracking count.
  await save({ dateOn: false, gradeOn: false, self: false })
  expect((await s.read()).completion_criteria).toBeNull()
})

test('a course total counts only when it is released', async () => {
  const { t, student, courseId } = s
  await criteria({ grade: 50 })
  const item = await itemFor(t.ctx, await t.make.assignment({ course_id: courseId }))
  await updateItem(t.ctx, item, { max_points: 10, is_visible: false })
  const mark = async (points: number) => record(t.ctx, await itemFor(t.ctx, { id: item.activity_id } as never), student.id, points)
  await mark(8)
  await t.jobs.all()
  expect(await finished()).toBeNull()
  await updateItem(t.ctx, item, { is_visible: true })
  await t.jobs.all()
  expect(await finished()).not.toBeNull()
  await mark(4)
  await t.jobs.all()
  expect(await finished()).toBeNull()
})

test('a date is checked when it comes', async () => {
  const { t } = s
  await t.at('2026-01-05 09:00')
  await criteria({ date: '2026-01-05T10:00:00Z' })
  await t.jobs.run('course-completion-dates')
  expect(await finished()).toBeNull()
  await t.at('2026-01-05 11:00')
  await t.jobs.run('course-completion-dates')
  expect(await finished()).not.toBeNull()
})

test('students say that they are done only where the course asks for it', async () => {
  const { t, student, teacher, courseId } = s
  const api = t.as(student).courses
  await expect(api.myCompletion({ courseId })).rejects.toMatchObject(forbidden)
  await criteria({ grade: 50 })
  expect(await api.myCompletion({ courseId })).toMatchObject({ completedAt: null, match: 'all', parts: [{ label: 'Course total of at least 50%', isMet: false }], asks: false })
  await expect(api.complete({ courseId })).rejects.toMatchObject(forbidden)
  expect(await api.status({ courseId })).toEqual({ isFinished: false, asks: false })

  await criteria({ self: true })
  expect(await api.status({ courseId })).toEqual({ isFinished: false, asks: true })
  await api.complete({ courseId })
  expect(await api.status({ courseId })).toEqual({ isFinished: true, asks: false })
  expect(await api.myCompletion({ courseId })).toMatchObject({ completedAt: expect.any(Date), asks: false })
  for (const call of [() => t.as(teacher).courses.myCompletion({ courseId }), () => t.as(teacher).courses.complete({ courseId })])
    await expect(call()).rejects.toMatchObject(forbidden)
  expect(await t.as(teacher).courses.status({ courseId })).toBeNull()
})

test('a teacher who tries out the role of a student sees the page without the button', async () => {
  const { t, teacher, courseId } = s
  await criteria({ self: true })
  await startSwitch(await t.ctxOf(teacher), s.course, 'student')
  expect(await t.as(teacher).courses.myCompletion({ courseId })).toMatchObject({ asks: false, parts: [{ label: 'Student marked the course complete' }] })
})

test('the report says who met what, in as many queries for many students as for few', async () => {
  const { t, student, courseId } = s
  const one = await task()
  await criteria({ activities: { match: 'all', ids: [one.id] }, grade: 40, self: true })
  await did(t.ctx, one, student.id, 'manual')
  expect(await report()).toEqual({
    code: 'BIO-101',
    perPage: 25,
    total: 1,
    labels: ['1 activity done', 'Course total of at least 40%', 'Student marked the course complete'],
    students: [{ id: student.id, name: 'Zoe Yang', completedAt: null, met: [true, false, false] }],
  })
  const few = await queriesOf(t, () => report())
  for (let count = 0; count < 8; count++) await t.make.student(s.course)
  expect(await queriesOf(t, () => report())).toBe(few)
  expect((await report()).total).toBe(9)
  expect((await report({ search: 'nobody like this' })).students).toEqual([])

  const ben = await t.make.student(s.course, { name: 'Ben 100%' })
  expect((await report({ search: '100%' })).students.map((row) => row.name)).toEqual(['Ben 100%'])
  await t.db
    .updateTable('enrolments')
    .set({ completed_at: inDays(-1) })
    .where('user_id', '=', student.id)
    .execute()
  await t.db.updateTable('enrolments').set({ completed_at: new Date() }).where('user_id', '=', ben.id).execute()
  const latest = await report({ order: 'completed' })
  expect(latest.students.slice(0, 2).map((row) => row.name)).toEqual(['Ben 100%', 'Zoe Yang'])
  expect(latest.students[2]?.completedAt).toBeNull()
  expect((await t.as(s.teacher).courses.completion({ courseId })).finished).toBe(2)
})

test('the file has every student and no formulas', async () => {
  const { t, student, teacher } = s
  await t.db.updateTable('users').set({ name: '=1+1' }).where('id', '=', student.id).execute()
  await did(t.ctx, await task(), student.id, 'manual')
  const answer = await t.http(teacher).get(`/courses/${s.courseId}/reports/completion/export`)
  expect(answer.headers['content-disposition']).toContain('bio-101-completion.csv')
  expect(answer.body.startsWith('\uFEFF')).toBe(true)
  const [head, row, end] = answer.body.slice(1).trimEnd().split(/\r?\n/)
  expect(head).toMatch(/^"?Name"?,"?Email"?,.*"?Completed on \(UTC\)"?$/)
  expect(row).toContain("'=1+1")
  expect(row).toContain(student.email)
  expect(row).toContain('Yes')
  expect(end).toBeUndefined()
  expect(await s.log()).toContain('course_completion.downloaded')
})

test('with separate groups an assistant reads only about their own students', async () => {
  const { t, courseId, student, teacher } = s
  const assistant = await t.make.assistant(s.course)
  const mine = await t.make.student(s.course, { name: 'Mine Alone' })
  await t.make.groupOf(s.course, [assistant, mine])
  await s.change({ group_mode: 'separate' })
  expect((await report({}, assistant)).students.map((row) => row.name)).toEqual(['Mine Alone'])
  expect(await csv(assistant)).toContain('Mine Alone')
  expect(await csv(assistant)).not.toContain(student.email)
  expect(await csv(teacher)).toContain(student.email)
  expect((await t.as(teacher).courses.completionReport({ courseId, search: '', order: 'name', page: 1 })).total).toBe(2)
})

test('checking a whole course takes no query for each student', async () => {
  const { t } = s
  const one = await task()
  for (const parts of [null, { activities: { match: 'all', ids: [one.id] }, grade: 40 }]) {
    if (parts) await criteria(parts)
    const few = await queriesOf(t, () => evaluateAll({ ...t.ctx, memo: new Map() }, s.courseId))
    for (let count = 0; count < 6; count++) await t.make.student(s.course)
    expect(await queriesOf(t, () => evaluateAll({ ...t.ctx, memo: new Map() }, s.courseId))).toBe(few)
  }
})

test('changes in the gradebook ask for one check, and only when they matter', async () => {
  const { t } = s
  const item = await itemFor(t.ctx, await t.make.assignment({ course_id: s.courseId }))
  await criteria({ grade: 50 })
  await t.jobs.all()
  const checks = async () => (await t.jobs.all()).filter((name) => name === 'courses.check-completion').length
  await updateItem(t.ctx, item, { title: 'Another title' })
  expect(await checks()).toBe(0)
  await updateItem(t.ctx, item, { weight: 30 })
  await updateItem(t.ctx, item, { weight: 40 })
  expect(await checks()).toBe(1)
})

test('chosen activities that nobody can do any more are left out, and the page says so', async () => {
  const { t, student, courseId } = s
  const one = await task()
  await criteria({ activities: { match: 'all', ids: [one.id] }, self: true })
  expect((await settings()).dropped).toBe(false)
  await t.db.updateTable('activities').set({ completion_rule: 'none' }).where('id', '=', one.id).execute()
  await t.as(student).courses.complete({ courseId })
  expect(await finished()).not.toBeNull()
  expect(await settings()).toMatchObject({ dropped: true, sections: [], values: { activityIds: [] } })
  await save({})
  expect((await s.read()).completion_criteria).toEqual({ match: 'all', self: true })
})
