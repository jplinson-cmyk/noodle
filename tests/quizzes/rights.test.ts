import { beforeEach, expect, test } from 'vitest'
import { stampOf } from '../../server/modules/quizzes/answers.ts'
import { attemptFilter, overrideInput } from '../../shared/quizzes.ts'
import type { Everybody } from '../kit/index.ts'
import { makeScene } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
let who: Everybody
let activityId: number
/** An open attempt of `student` and a finished one of `otherStudent`, who is not in the group of the assistant. */
let open: { id: number; answerId: number }
let theirs: { id: number; answerId: number }

beforeEach(async () => {
  s = await makeScene()
  who = await s.t.everybody(s.course)
  const quiz = await s.quiz({ max_attempts: null, behaviour: 'adaptive' }, {}, ['essay', 'short_answer'])
  activityId = quiz.id
  const id = await s.start(quiz, who.student)
  open = { id, answerId: (await s.answer(id, 'short_answer')).id }
  const other = await s.finished(quiz, who.otherStudent)
  theirs = { id: other, answerId: (await s.answer(other, 'essay')).id }
})

const reading = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const staff = { ...reading, student: 403, otherStudent: 403 } as const
const editing = { ...staff, assistant: 403 } as const

test('who takes the quiz', async () => {
  await who.expectRights((api) => api.quizzes.home({ activityId }), reading)
  await who.expectRights((api) => api.quizzes.start({ activityId }), { ...reading, assistant: 403, teacher: 403, manager: 403, administrator: 403 })
})

test('an open attempt is only for the one who takes it', async () => {
  const { id, answerId } = open
  const only = { ...reading, otherStudent: 404, assistant: 403, teacher: 403, manager: 403, administrator: 403 } as const
  await who.expectRights((api) => api.quizzes.attempt({ id, page: null }), only)
  await who.expectRights((api) => api.quizzes.summary({ id }), only)
  await who.expectRights((api) => api.quizzes.next({ id, from: 1 }), only)
  await who.expectRights(async (api) => {
    const { response } = await s.answer(id, 'short_answer')
    return api.quizzes.save({ id, answerId, response: { text: 'Paris' }, stamp: stampOf(response) })
  }, only)
  await who.expectRights(async (api) => {
    const { response } = await s.answer(id, 'short_answer')
    return api.quizzes.check({ id, answerId, stamp: stampOf(response) })
  }, only)
  await who.expectRights((api) => api.quizzes.flag({ id, answerId, flagged: true }), only)
  // Nothing to try again, no such upload and no such file: the student gets further than the rest.
  await who.expectRights((api) => api.quizzes.tryAgain({ id, answerId }), { ...only, student: 403 })
  await who.expectRights((api) => api.quizzes.addFiles({ id, answerId, uploads: ['x'] }), { ...only, student: 400 })
  await who.expectRights((api) => api.quizzes.removeFile({ id, answerId, fileId: 1 }), { ...only, student: 404 })
  await who.expectRights((api) => api.quizzes.timeUp({ id }), only)
  // The student hands it in first. After that staff only hear that it has ended.
  await who.expectRights((api) => api.quizzes.submit({ id }), { ...reading, otherStudent: 404 })
})

test('who looks back at an attempt and marks it', async () => {
  // Staff also see one that is not finished, in the groups they reach.
  await who.expectRights((api) => api.quizzes.review({ id: open.id }), { ...reading, student: 403, otherStudent: 404 })
  await who.expectRights((api) => api.quizzes.review({ id: theirs.id }), { ...reading, student: 404, assistant: 404 })
  await who.expectRights((api) => api.quizzes.mark({ ...theirs, points: '1', comment: '' }), { ...reading, student: 404, otherStudent: 403, assistant: 404 })
})

test('who previews the quiz', async () => {
  await who.expectRights((api) => api.quizzes.previewStart({ activityId }), staff)
  // A key of somebody else is no key.
  const other = { ...staff, assistant: 409, teacher: 409, manager: 409, administrator: 409 } as const
  await who.expectRights((api) => api.quizzes.previewFill({ activityId, key: 'x' }), other)
  await who.expectRights((api) => api.quizzes.previewFinish({ activityId, key: 'x', responses: {} }), other)
})

test('who sees results', async () => {
  const filter = { activityId, ...attemptFilter.parse({}), size: 30 }
  await who.expectRights((api) => api.quizzes.frame({ activityId }), staff)
  await who.expectRights((api) => api.quizzes.grades(filter), staff)
  await who.expectRights((api) => api.quizzes.responses({ ...filter, parts: ['response'] }), staff)
  await who.expectRights((api) => api.quizzes.statistics({ activityId, group: null, from: 'highest' }), staff)
  await who.expectRights((api) => api.quizzes.manual({ activityId, group: null }), staff)
  await who.expectRights((api) => api.quizzes.manualQuestion({ activityId, group: null, slot: 1, which: 'all', size: 20, page: 1 }), staff)
  await who.expectRights((_, person) => s.t.http(person).get(`/activities/${activityId}/reports/download?report=grades&format=csv`), staff)
  const save = async (points: string) => {
    const { points: was } = await s.answer(theirs.id, 'essay')
    return { activityId, marks: [{ id: theirs.answerId, points, comment: '', was: { points: was === null ? '' : String(was), comment: '' } }] }
  }
  await who.expectRights(async (api) => api.quizzes.manualSave(await save('1')), { ...staff, assistant: 404 })
})

test('who changes results and overrides', async () => {
  await who.expectRights((api) => api.quizzes.regrade({ activityId, attempts: null, group: null, save: true }), editing)
  await who.expectRights((api) => api.quizzes.overrides({ activityId, kind: 'user' }), editing)
  const typed = { ...overrideInput.parse({ who: null, opens_at: null, due_at: null, closes_at: null, minutes: 5, attempts: null, password: '', drop_password: false }) }
  await who.expectRights(async (api) => {
    await s.t.db.deleteFrom('quiz_overrides').execute()
    return api.quizzes.saveOverride({ activityId, kind: 'user', id: null, ...typed, who: who.student.id })
  }, editing)
  await who.expectRights(async (api) => {
    await s.t.db.deleteFrom('quiz_overrides').execute()
    const { id } = await s.t.make.quizOverride({ activity_id: activityId, user_id: who.student.id })
    return api.quizzes.deleteOverride({ activityId, id })
  }, editing)
  await who.expectRights((api) => api.quizzes.deleteAttempts({ activityId, attempts: [theirs.id] }), editing)
})

test('nothing works on another kind of activity, and nobody marks their own work', async () => {
  const page = await s.t.make.page({ course_id: s.course.id })
  const teacher = s.t.as(who.teacher).quizzes
  const at = { activityId: page.id }
  for (const call of [() => teacher.home(at), () => teacher.start(at), () => teacher.frame(at), () => teacher.previewStart(at), () => teacher.overrides({ ...at, kind: 'user' })])
    await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })

  // Somebody who took it as a student and is a manager now.
  await s.t.db.updateTable('users').set({ site_role: 'manager' }).where('id', '=', who.otherStudent.id).execute()
  const own = s.t.as(who.otherStudent).quizzes
  await expect(own.mark({ ...theirs, points: '1', comment: '' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  const marks = [{ id: theirs.answerId, points: '1', comment: '', was: { points: '', comment: '' } }]
  await expect(own.manualSave({ activityId, marks })).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
  expect((await s.answer(theirs.id, 'essay')).points).toBeNull()
})
