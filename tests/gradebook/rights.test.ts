import { beforeEach, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import type { Everybody, Outcome, Role } from '../kit/index.ts'
import { type Class, category, empty, events, item, makeClass, refused, table } from './class.ts'

let c: Class
let who: Everybody
let courseId: number
let exam: { id: number }
let part: { id: number }
beforeEach(async () => {
  c = await makeClass()
  courseId = c.courseId
  who = await c.t.everybody(c.course)
  part = await c.part('Coursework')
  exam = await c.item({ title: 'Paper exam' })
})

type Table = Record<Role, Outcome>
const everyone: Table = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' }
const staff: Table = { ...everyone, student: 403, otherStudent: 403 }
const teaching: Table = { ...staff, assistant: 403 }
const students: Table = { ...everyone, assistant: 403, teacher: 403, manager: 403, administrator: 403 }
const site: Table = { ...teaching, stranger: 403, teacher: 403, manager: 403 }
const group = null
const word = { name: 'Taking part', words: 'Rarely\nOften', description: '' }
const letters = { own: true, rows: [{ letter: 'A', lower: 0 }] }
const outcome = { name: 'Reads a sky map', short_name: 'AST1', description: '', scale_id: null, linked: [] }

test('the pages of a student', async () => {
  await who.expectRights((api) => api.gradebook.mine({ courseId }), students)
  await who.expectRights((api) => api.gradebook.overview(), { ...everyone, stranger: 'ok' })
  await who.expectRights((api) => api.gradebook.outcomes({ courseId }), everyone)
  await c.t.db.updateTable('courses').set({ show_grades: false }).execute()
  await who.expectRights((api) => api.gradebook.mine({ courseId }), { ...students, student: 403, otherStudent: 403 })
})

test('what staff read', async () => {
  await who.expectRights((api) => api.gradebook.about({ courseId }), staff)
  await who.expectRights((api) => api.gradebook.table({ courseId, ...table }), staff)
  await who.expectRights((api) => api.gradebook.single({ courseId, group, item: exam.id, student: null }), staff)
  await who.expectRights((api) => api.gradebook.user({ courseId, group, student: 'all', asStudent: false, page: 1 }), staff)
  await who.expectRights((api) => api.gradebook.summary({ courseId, group }), staff)
  await who.expectRights((api) => api.gradebook.history({ courseId, ...events }), staff)
  await who.expectRights((api) => api.gradebook.exportItems({ courseId }), staff)
  await who.expectRights((_, person) => c.t.http(person).get(`/courses/${courseId}/grades/export`), staff)
  await who.expectRights((api) => api.gradebook.collapse({ courseId, column: 'total-0', on: true }), staff)
})

test('marks: the assistant reaches the own group only', async () => {
  const cell = { courseId, itemId: exam.id, studentId: who.student.id }
  const dialog = { points: '60', feedback: '', excluded: false, is_hidden: false, hidden_until: null, locked: false, shown: { points: '', feedback: '' } }
  await who.expectRights((api) => api.gradebook.mark({ ...cell, value: '50' }), staff)
  await who.expectRights((api) => api.gradebook.details(cell), staff)
  await who.expectRights((api) => api.gradebook.saveDetails({ ...cell, ...dialog }), staff)
  await who.expectRights((api) => api.gradebook.fillZeros({ courseId, itemId: exam.id, group }), staff)
  const lines = { courseId, group, item: exam.id, student: null }
  await who.expectRights((api) => api.gradebook.saveSingle({ ...lines, rows: [{ id: who.student.id, shown: empty, typed: empty }] }), staff)
  await who.expectRights((api) => api.gradebook.fill({ ...lines, bulk: 'all', bulk_points: '70' }), staff)

  const { item: essay } = await c.graded('assignment')
  await who.expectRights(async (api) => {
    await c.mark(essay, 10, who.student)
    await api.gradebook.useActivityMark({ ...cell, itemId: essay.id })
  }, staff)

  // The student of the other group.
  const other = { ...cell, studentId: who.otherStudent.id }
  const outside: Table = { ...staff, student: 403, otherStudent: 403, assistant: 404 }
  await who.expectRights((api) => api.gradebook.details(other), outside)
  await who.expectRights((api) => api.gradebook.mark({ ...other, value: '50' }), outside)
  await who.expectRights((api) => api.gradebook.single({ courseId, group, item: null, student: other.studentId }), outside)
  await who.expectRights((api) => api.gradebook.saveDetails({ ...other, ...dialog }), outside)
  await who.expectRights((api) => api.gradebook.user({ courseId, group, student: other.studentId, asStudent: false, page: 1 }), outside)
  await who.expectRights((api) => api.gradebook.table({ courseId, ...table, group: who.otherGroup.id }), outside)
  await who.expectRights((_, person) => c.t.http(person).get(`/courses/${courseId}/grades/export?group=${who.otherGroup.id}`), outside)
  const { students: seen, total } = await c.table({}, who.assistant)
  expect([seen.map((one) => one.name), total]).toEqual([['Stella Student'], 1])
  // Nor is anything about them in the lists: the marks above are of both students.
  expect((await c.history({}, who.teacher)).events.some((event) => event.student === who.otherStudent.name)).toBe(true)
  const api = c.as(who.assistant)
  const lists = [
    await c.history({}, who.assistant),
    await c.history({ student: other.studentId }, who.assistant),
    await api.user({ courseId, group, student: 'all', asStudent: false, page: 1 }),
  ]
  expect(JSON.stringify(lists)).not.toContain(who.otherStudent.name)
  await c.as(c.teacher).fillZeros({ courseId, itemId: exam.id, group })
  expect((await api.summary({ courseId, group })).items[0]).toMatchObject({ title: 'Paper exam', marks: 1 })
})

test('the setup is for teachers', async () => {
  await who.expectRights((api) => api.gradebook.setup({ courseId }), teaching)
  await who.expectRights((api) => api.gradebook.item({ courseId, itemId: exam.id }), teaching)
  await who.expectRights((api) => api.gradebook.saveItem({ courseId, itemId: null, form: { ...item, title: 'Oral test' } }), teaching)
  await who.expectRights((api) => api.gradebook.saveItem({ courseId, itemId: exam.id, form: { ...item, title: 'Paper exam' } }), teaching)
  await who.expectRights((api) => api.gradebook.release({ courseId, key: `item-${exam.id}`, on: false }), teaching)
  await who.expectRights((api) => api.gradebook.lock({ courseId, key: `category-${part.id}`, on: true }), teaching)
  await who.expectRights((api) => api.gradebook.saveWeights({ courseId, weights: { [`item-${exam.id}`]: 40 } }), teaching)
  await who.expectRights((api) => api.gradebook.step({ courseId, key: `item-${exam.id}`, by: -1 }), teaching)
  await who.expectRights((api) => api.gradebook.moveTo({ courseId, keys: [`item-${exam.id}`], moveTo: part.id }), teaching)
  await who.expectRights((api) => api.gradebook.category({ courseId, categoryId: part.id }), teaching)
  await who.expectRights((api) => api.gradebook.saveCategory({ courseId, categoryId: 0, form: { ...category, isTotal: true } }), teaching)
  await who.expectRights(async (api) => {
    const { id } = await c.part('Extra')
    await api.gradebook.deleteCategory({ courseId, categoryId: id })
  }, teaching)
  await who.expectRights(async (api) => {
    const { id } = await c.item()
    await api.gradebook.deleteItem({ courseId, itemId: id })
  }, teaching)
})

test('letters, scales, outcomes and imports of a course', async () => {
  await who.expectRights((api) => api.gradebook.letters({ courseId }), teaching)
  await who.expectRights((api) => api.gradebook.saveLetters({ courseId, form: letters }), teaching)
  await who.expectRights((api) => api.gradebook.scales({ courseId }), teaching)
  await who.expectRights((api) => api.gradebook.saveScale({ courseId, scaleId: null, ...word }), teaching)
  await who.expectRights(async (api) => {
    const { id } = await c.t.make.scale({ course_id: courseId })
    await api.gradebook.deleteScale({ courseId, scaleId: id })
  }, teaching)
  await who.expectRights((api) => api.gradebook.saveOutcome({ courseId, outcomeId: null, ...outcome }), teaching)
  await who.expectRights(async (api) => {
    const { id } = await c.t.make.outcome({ course_id: courseId })
    await api.gradebook.deleteOutcome({ courseId, outcomeId: id })
  }, teaching)

  const text = `Email,Paper exam\n${who.student.email},70\n`
  const upload = async (person: Everybody[Role]) => (person ? c.t.http(person).upload('grades.csv', text) : 'x')
  await who.expectRights(async (api, person) => api.gradebook.readImport({ courseId, file: await upload(person) }), teaching)
  await who.expectRights(async (api, person) => api.gradebook.saveImport({ courseId, file: await upload(person), map: ['email', `item-${exam.id}`], replace: false }), teaching)
})

test('letters and scales of the site', async () => {
  await who.expectRights((api) => api.gradebook.letters({ courseId: null }), site)
  await who.expectRights((api) => api.gradebook.saveLetters({ courseId: null, form: letters }), site)
  await who.expectRights((api) => api.gradebook.scales({ courseId: null }), site)
  await who.expectRights((api) => api.gradebook.saveScale({ courseId: null, scaleId: null, ...word }), site)
  const shared = await c.t.make.scale({ course_id: null })
  await refused(c.as(c.teacher).deleteScale({ courseId, scaleId: shared.id }), 404)
  await who.expectRights((api) => api.gradebook.deleteScale({ courseId: null, scaleId: shared.id }), site)
})

test('ids of another course are not there', async () => {
  const { make } = c.t
  const other = await make.course()
  const away = {
    item: await make.gradeItem({ course_id: other.id }),
    category: await gradebook.saveCategory(await c.t.ctxOf(await make.teacher(other)), other.id, { name: 'Away' }),
    student: await make.student(other),
    scale: await make.scale({ course_id: other.id }),
    outcome: await make.outcome({ course_id: other.id }),
    activity: await make.quiz({ course_id: other.id }),
  }
  const api = c.as(c.teacher)
  const keys = [`item-${away.item.id}`, `category-${away.category.id}`]
  await refused(c.type(away.item, '50'), 404)
  await refused(c.type(exam, '50', away.student), 404)
  await refused(api.details({ courseId, itemId: away.item.id, studentId: c.amina.id }), 404)
  await refused(api.fillZeros({ courseId, itemId: away.item.id, group }), 404)
  await refused(api.item({ courseId, itemId: away.item.id }), 404)
  await refused(api.saveItem({ courseId, itemId: away.item.id, form: { ...item, title: 'Mine now' } }), 404)
  await refused(api.deleteItem({ courseId, itemId: away.item.id }), 404)
  await refused(api.category({ courseId, categoryId: away.category.id }), 404)
  await refused(api.saveCategory({ courseId, categoryId: away.category.id, form: { ...category, name: 'Mine now' } }), 404)
  await refused(api.deleteCategory({ courseId, categoryId: away.category.id }), 404)
  for (const key of keys) {
    await refused(api.release({ courseId, key, on: true }), 404)
    await refused(api.lock({ courseId, key, on: true }), 404)
    await refused(api.step({ courseId, key, by: 1 }), 404)
    await refused(api.moveTo({ courseId, keys: [key], moveTo: null }), 404)
  }
  await refused(api.moveTo({ courseId, keys: [`item-${exam.id}`], moveTo: away.category.id }), 404)
  await refused(api.single({ courseId, group, item: away.item.id, student: null }), 404)
  await refused(api.single({ courseId, group, item: null, student: away.student.id }), 404)
  await refused(api.user({ courseId, group, student: away.student.id, asStudent: false, page: 1 }), 404)
  await refused(c.history({ item: away.item.id }), 404)
  await refused(c.table({ sort: String(away.item.id) }), 404)
  await refused(api.saveScale({ courseId, scaleId: away.scale.id, ...word }), 404)
  await refused(api.deleteScale({ courseId, scaleId: away.scale.id }), 404)
  await refused(api.saveOutcome({ courseId, outcomeId: away.outcome.id, ...outcome }), 404)
  await refused(api.deleteOutcome({ courseId, outcomeId: away.outcome.id }), 404)
  expect(await c.t.db.selectFrom('grade_items').select('title').where('id', '=', away.item.id).executeTakeFirst()).toEqual({ title: away.item.title })
  // Not even in the choices of a form.
  await expect(api.saveOutcome({ courseId, outcomeId: null, ...outcome, linked: [away.activity.id] })).rejects.toThrow()
  await expect(api.saveOutcome({ courseId, outcomeId: null, ...outcome, scale_id: away.scale.id })).rejects.toThrow()
})

test('who left the course has nothing here any more', async () => {
  const pages = (user: { id: number }) => c.t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', user.id).execute()
  await c.table()
  await pages(c.teacher)
  await refused(c.table(), 404)
  await refused(c.type(exam, '50'), 404)
  await c.as(c.amina).mine({ courseId })
  await pages(c.amina)
  await refused(c.as(c.amina).mine({ courseId }), 404)
  expect(await c.as(c.amina).overview()).toEqual({ studying: [], marking: [] })
})

test('nobody marks themselves', async () => {
  // A teacher of the course who is also in the list: a manager who learns here.
  const both = await c.t.make.manager({ name: 'Mona Both' })
  await c.t.make.enrolment({ user_id: both.id, course_id: courseId, role: 'student' })
  await refused(c.type(exam, '100', both, both), 403)
  await refused(c.as(both).details({ courseId, itemId: exam.id, studentId: both.id }), 403)
  const line = { id: both.id, shown: empty, typed: { ...empty, points: '100' } }
  expect(await c.as(both).saveSingle({ courseId, group, item: exam.id, student: null, rows: [line] })).toBe(0)
  await c.as(both).fill({ courseId, group, item: exam.id, student: null, bulk: 'all', bulk_points: '100' })
  await c.as(both).fillZeros({ courseId, itemId: exam.id, group })
  expect(await c.grade(exam, both)).toBeUndefined()
  expect((await c.table({}, both)).students.find((one) => one.id === both.id)?.isMe).toBe(true)
})
