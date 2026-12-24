import { beforeEach, expect, test } from 'vitest'
import { newRow } from '../../shared/lesson.ts'
import type { Everybody } from '../kit/index.ts'
import { makeScene, type Scene } from './scene.ts'

let s: Scene
let who: Everybody
/** An essay of `student` in a finished attempt, and one of `otherStudent`. */
let mine: { activityId: number; attemptId: number }
let theirs: typeof mine
let pageId: number
let activityId: number

beforeEach(async () => {
  s = await makeScene()
  const activity = await s.lesson({ allows_retakes: true })
  activityId = activity.id
  pageId = await s.page(activity, 'essay', 'Why?')
  who = await s.t.everybody(s.course)
  const take = async (user: Everybody['student']) => {
    const p = await s.play(activity, user)
    await p.answer('Because')
    return p.at
  }
  mine = await take(who.student)
  theirs = await take(who.otherStudent)
})

const reading = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const staff = { ...reading, student: 403, otherStudent: 403 } as const
const editing = { ...staff, assistant: 403 } as const

test('who may take the lesson', async () => {
  await who.expectRights((api) => api.lesson.header({ activityId }), reading)
  await who.expectRights((api) => api.lesson.home({ activityId }), reading)
  await who.expectRights((api) => api.lesson.current({ activityId }), reading)
  await who.expectRights((api) => api.lesson.start({ activityId }), reading)
  await who.expectRights((api) => api.lesson.restart({ activityId }), reading)
})

test('an attempt is only for the one who took it', async () => {
  const own = { ...reading, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const
  await who.expectRights((api) => api.lesson.press({ ...mine, pageId, button: 'x' }), own)
  await who.expectRights((api) => api.lesson.answer({ ...mine, pageId, given: 'x' }), own)
  await who.expectRights((api) => api.lesson.skip({ ...mine, pageId }), own)
  await who.expectRights((api) => api.lesson.retry({ ...mine, pageId }), own)
  await who.expectRights((api) => api.lesson.open({ ...mine, pageId }), own)
  await who.expectRights((api) => api.lesson.end(mine), own)
})

test('who may look back at an attempt', async () => {
  // Not while the lesson does not allow it.
  await who.expectRights((api) => api.lesson.attempt(mine), { ...reading, student: 403, otherStudent: 404 })
  await s.db.updateTable('lessons').set({ allows_review: true }).execute()
  await who.expectRights((api) => api.lesson.attempt(mine), { ...reading, otherStudent: 404 })
  // The assistant is not in the group of the other student.
  await who.expectRights((api) => api.lesson.attempt(theirs), { ...reading, student: 404, assistant: 404 })
})

test('who sees reports', async () => {
  await who.expectRights((api) => api.lesson.attempts({ activityId }), staff)
  await who.expectRights((api) => api.lesson.questions({ activityId }), staff)
  await who.expectRights((api) => api.lesson.essays({ activityId }), staff)
  await who.expectRights((_, person) => s.t.http(person).get(`/activities/${activityId}/lesson/reports/download`), staff)
  const seen = await s.t.as(who.assistant).lesson.attempts({ activityId })
  expect([seen.groups, seen.students.map((one) => one.id), seen.summary.count]).toEqual([[{ id: who.group.id, name: 'Group A' }], [who.student.id], 1])
  await expect(s.t.as(who.assistant).lesson.attempts({ activityId, group: who.otherGroup.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await s.t.as(who.assistant).lesson.essays({ activityId })).essays.map((one) => one.name)).toEqual([who.student.name])
})

test('who marks essays', async () => {
  const essayOf = async (attempt: typeof mine) =>
    (await s.db.selectFrom('lesson_answers').select('id').where('lesson_attempt_id', '=', attempt.attemptId).where('max_points', 'is not', null).executeTakeFirstOrThrow()).id
  const [own, other] = [await essayOf(mine), await essayOf(theirs)]
  await who.expectRights((api) => api.lesson.markEssay({ activityId, answerId: own, points: 1, feedback: null }), staff)
  await who.expectRights((api) => api.lesson.markEssay({ activityId, answerId: other, points: 1, feedback: null }), { ...staff, assistant: 404 })
  // An answer of another lesson.
  const elsewhere = await s.lesson()
  await expect(s.t.as(s.teacher).lesson.markEssay({ activityId: elsewhere.id, answerId: own, points: 1, feedback: null })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('who deletes attempts', async () => {
  await who.expectRights(async (api, person) => {
    const { id } = await s.make.lessonAttempt({ activity_id: activityId, user_id: who.student.id })
    expect(person === null || person.id > 0).toBe(true)
    return api.lesson.deleteAttempt({ activityId, attemptId: id })
  }, editing)
})

test('who builds pages', async () => {
  const page = { type: 'content' as const, title: 'New', body: null, in_menu: true, allows_several: false, answers: [newRow({ text: 'Go' })] }
  const extra = await s.page(await s.db.selectFrom('activities').selectAll().where('id', '=', activityId).executeTakeFirstOrThrow(), 'content', 'Extra')
  await who.expectRights((api) => api.lesson.pages({ activityId }), editing)
  await who.expectRights((api) => api.lesson.page({ activityId, pageId }), editing)
  await who.expectRights((api) => api.lesson.newPage({ activityId, type: 'choice', after: null }), editing)
  await who.expectRights((api) => api.lesson.addPage({ activityId, after: null, page }), editing)
  await who.expectRights((api) => api.lesson.changePage({ activityId, pageId: extra, page }), editing)
  await who.expectRights((api) => api.lesson.movePage({ activityId, pageId, by: 1 }), editing)
  await who.expectRights((api) => api.lesson.copyPage({ activityId, pageId }), editing)
  await who.expectRights(async (api) => {
    const { id } = await s.make.lessonPage({ activity_id: activityId })
    return api.lesson.deletePage({ activityId, pageId: id })
  }, editing)
  await who.expectRights((api) => api.lesson.settingsForm({ courseId: s.course.id, activityId }), editing)
  await who.expectRights((api) => api.lesson.settingsForm({ courseId: s.course.id, activityId: null }), editing)
})

test('the links at the top are the ones a person may use', async () => {
  const links = async (user: Everybody['student']) => (await s.t.as(user).lesson.header({ activityId })).links.map((link) => link.label)
  expect(await links(who.student)).toEqual([])
  expect(await links(who.assistant)).toEqual(['Lesson', 'Reports', 'Mark essays'])
  expect(await links(who.teacher)).toEqual(['Lesson', 'Settings', 'Edit pages', 'Reports', 'Mark essays'])
})

test('nothing works on another kind of activity, and nobody marks their own work', async () => {
  const page = await s.make.page({ course_id: s.course.id })
  const teacher = s.t.as(s.teacher).lesson
  const at = { activityId: page.id }
  for (const call of [() => teacher.home(at), () => teacher.attempts(at), () => teacher.pages(at), () => teacher.start(at)])
    await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })

  // Somebody who took it as a student and is a manager now.
  const essay = await s.db.selectFrom('lesson_answers').select('id').where('lesson_attempt_id', '=', mine.attemptId).where('max_points', 'is not', null).executeTakeFirstOrThrow()
  await s.db.updateTable('users').set({ site_role: 'manager' }).where('id', '=', who.student.id).execute()
  const own = s.t.as(who.student).lesson
  expect((await own.essays({ activityId })).essays.map((one) => one.own)).toEqual([true, false])
  await expect(own.markEssay({ activityId, answerId: essay.id, points: 1, feedback: null })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'You cannot mark your own work.' })
})
