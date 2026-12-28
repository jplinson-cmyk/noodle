import { beforeEach, test } from 'vitest'
import type { Everybody } from '../kit/index.ts'
import { makeScene, reset, type Scene, settingsOf } from './scene.ts'

let s: Scene
let e: Everybody
let here: { courseId: number }
beforeEach(async () => {
  s = await makeScene()
  e = await s.t.everybody(s.course)
  here = { courseId: s.courseId }
})

const everybody = { guest: 'login', stranger: 'ok', student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const inside = { ...everybody, stranger: 404 } as const
const staff = { ...inside, student: 403, otherStudent: 403 } as const
const teachers = { ...staff, assistant: 403 } as const
const managers = { ...teachers, teacher: 403 } as const

test('the catalogue and making a course', async () => {
  await e.expectRights((api) => api.courses.list({ search: '', category: null, status: '', page: 1 }), everybody)
  const site = { ...managers, stranger: 403 } as const
  await e.expectRights((api) => api.courses.newForm({ category: null }), site)
  const { values } = await s.t.as(s.manager).courses.newForm({ category: s.course.category_id })
  await e.expectRights((api, _, role) => api.courses.create({ ...values, title: 'New', code: role }), site)
})

test('the settings', async () => {
  await e.expectRights((api) => api.courses.form(here), teachers)
  const form = await settingsOf(s, e.teacher)
  await e.expectRights((api) => api.courses.save(form), teachers)
  await e.expectRights((api) => api.courses.removeCover(here), teachers)
  await e.expectRights((api) => api.courses.closeJoining(here), teachers)
  await e.expectRights((api) => api.courses.delete(here).then(() => s.change({ deleted_at: null })), managers)
  // Whoever cannot bring a course back is not told that it is there.
  await s.change({ deleted_at: new Date() })
  await e.expectRights((api) => api.courses.restore(here).then(() => s.change({ deleted_at: new Date() })), {
    ...managers,
    student: 404,
    otherStudent: 404,
    assistant: 404,
    teacher: 404,
  })
})

test('making a key lets people in, so it is for teachers', async () => {
  await e.expectRights(async (api) => {
    await s.change({ self_enrolment: false })
    await api.courses.openJoining(here)
  }, teachers)
})

test('coming in', async () => {
  await e.expectRights((api) => api.courses.joining(here), inside)
  // Who runs the site may come in, but not with a wrong key.
  await e.expectRights((api) => api.courses.join({ ...here, key: 'NOTHING' }), { ...inside, manager: 400, administrator: 400 })
  // Nobody comes in as a guest where there is no guest access.
  await e.expectRights((api) => api.courses.visit({ ...here, password: '' }), {
    ...inside,
    student: 404,
    otherStudent: 404,
    assistant: 404,
    teacher: 404,
    manager: 404,
    administrator: 404,
  })
})

test('completion', async () => {
  const { values } = await s.t.as(e.teacher).courses.completion(here)
  await e.expectRights((api) => api.courses.completion(here), teachers)
  await e.expectRights((api) => api.courses.saveCompletion({ ...here, ...values }), teachers)
  await e.expectRights((api) => api.courses.completionReport({ ...here, search: '', order: 'name', page: 1 }), staff)
  await e.expectRights((_, person) => s.t.http(person).get(`/courses/${s.courseId}/reports/completion/export`), staff)
  await e.expectRights((api) => api.courses.status(here), inside)
  await s.change({ completion_criteria: { match: 'all', self: true } })
  const students = { ...inside, assistant: 403, teacher: 403, manager: 403, administrator: 403 } as const
  await e.expectRights((api) => api.courses.myCompletion(here), students)
  await e.expectRights((api) => api.courses.complete(here), students)
})

test('copying, importing and resetting', async () => {
  await e.expectRights((api) => api.courses.copyForm(here), managers)
  await e.expectRights((api) => api.courses.copies(here), managers)
  const { values } = await s.t.as(s.manager).courses.copyForm(here)
  await e.expectRights((api, _, role) => api.courses.copy({ ...here, ...values, code: role }), managers)

  const other = await s.t.make.course()
  const section = await s.t.make.section({ course_id: other.id, position: 0 })
  await s.t.make.enrolment({ course_id: other.id, user_id: e.teacher.id, role: 'teacher' })
  const chosen = { ...here, sourceId: other.id, activities: true, names: true, visibility: true, groups: false, gradebook: false, sectionIds: [section.id], activityIds: [] }
  await e.expectRights((api) => api.courses.importSources({ ...here, search: '' }), teachers)
  await e.expectRights((api) => api.courses.importSource({ ...here, sourceId: other.id }), teachers)
  await e.expectRights((api) => api.courses.import(chosen), teachers)
  const { id } = await s.t.as(e.teacher).courses.import(chosen)
  await e.expectRights((api) => api.courses.importResult({ ...here, importId: id }), { ...teachers, manager: 404, administrator: 404 })

  const choices = reset({ events: true })
  await e.expectRights((api) => api.courses.resetForm(here), teachers)
  await e.expectRights((api) => api.courses.checkReset({ ...here, ...choices }), teachers)
  await e.expectRights((api) => api.courses.reset({ ...here, choices, confirmation: s.course.code }), teachers)
})
