import { beforeEach, expect, test } from 'vitest'
import { blankItem, type ItemForm } from '../../shared/feedback.ts'
import type { Everybody } from '../kit/index.ts'
import { makeScene, type Scene } from './scene.ts'

let s: Scene
let who: Everybody
let activityId: number
let pace: number
/** The response of `student`, and the one of `otherStudent`. */
let mine: number
let theirs: number

beforeEach(async () => {
  s = await makeScene()
  const activity = await s.survey({ is_anonymous: false, allows_many: true })
  activityId = activity.id
  pace = await s.rated(activity)
  who = await s.t.everybody(s.course)
  mine = (await s.answer(activity, who.student, { [pace]: 'a' })).number
  theirs = (await s.answer(activity, who.otherStudent, { [pace]: 'b' })).number
})

const reading = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const staff = { ...reading, student: 403, otherStudent: 403 } as const
const editing = { ...staff, assistant: 403 } as const
const nobody = { ...reading, stranger: 404, student: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const

test('who may answer', async () => {
  await who.expectRights((api) => api.feedback.home({ activityId }), reading)
  await who.expectRights((api) => api.feedback.form({ activityId }), reading)
  // Staff only look at it.
  const learners = { ...reading, assistant: 403, teacher: 403, manager: 403, administrator: 403 } as const
  await who.expectRights((api) => api.feedback.send({ activityId, anonymous: false, answers: { [pace]: 'a' } }), learners)
  expect(await s.t.as(who.teacher).feedback.form({ activityId })).toMatchObject({ preview: true, mayAnswer: true })

  await s.db
    .updateTable('activities')
    .set({ closes_at: new Date(Date.now() - 60_000) })
    .where('id', '=', activityId)
    .execute()
  await who.expectRights((api) => api.feedback.send({ activityId, anonymous: false, answers: { [pace]: 'a' } }), { ...learners, student: 403, otherStudent: 403 })
  expect(await s.t.as(who.student).feedback.form({ activityId })).toMatchObject({ mayAnswer: false, items: [] })

  await s.db.updateTable('activities').set({ is_visible: false }).where('id', '=', activityId).execute()
  await who.expectRights((api) => api.feedback.form({ activityId }), { ...reading, student: 404, otherStudent: 404 })
})

test('who may change the questions and the templates', async () => {
  const item = { ...blankItem('long_text'), prompt: 'Why?' } as ItemForm
  await who.expectRights((api) => api.feedback.questions({ activityId }), editing)
  await who.expectRights((api) => api.feedback.saveItem({ activityId, itemId: null, item }), editing)
  await who.expectRights((api) => api.feedback.moveItem({ activityId, itemId: pace, by: 1 }), editing)
  await who.expectRights(async (api, person) => {
    // One for each, or the second would find nothing to delete.
    const itemId = await s.item({ id: activityId } as never, 'label', { prompt: `For ${person?.name}` })
    await api.feedback.deleteItem({ activityId, itemId })
  }, editing)
  await who.expectRights(async (api) => {
    await s.item({ id: activityId } as never, 'label')
    await api.feedback.addPageBreak({ activityId })
  }, editing)

  await who.expectRights((api) => api.feedback.templates({ activityId }), editing)
  await who.expectRights((api) => api.feedback.saveTemplate({ activityId, title: 'Mine', everywhere: false }), editing)
  const own = async () => (await s.make.feedbackTemplate({ course_id: s.course.id, user_id: who.teacher.id })).id
  const id = await own()
  await who.expectRights((api) => api.feedback.useTemplate({ activityId, id, replace: false }), editing)
  await who.expectRights(async (api) => api.feedback.deleteTemplate({ activityId, id: await own() }), editing)
  const shared = async () => (await s.make.feedbackTemplate({ course_id: null, user_id: who.teacher.id })).id
  // What every course uses is for the people who manage the site.
  const site = { ...editing, teacher: 403 } as const
  await who.expectRights((api) => api.feedback.saveTemplate({ activityId, title: 'All', everywhere: true }), site)
  await who.expectRights(async (api) => api.feedback.deleteTemplate({ activityId, id: await shared() }), site)
})

test('who reads the answers', async () => {
  await who.expectRights((api) => api.feedback.analysis({ activityId }), staff)
  await who.expectRights((api) => api.feedback.responses({ activityId }), staff)
  await who.expectRights((api) => api.feedback.waiting({ activityId }), staff)
  await who.expectRights((_, person) => s.t.http(person).get(`/activities/${activityId}/feedback/export`), staff)
  await who.expectRights((api) => api.feedback.response({ activityId, number: mine }), staff)
  // The assistant is not in the group of the other student.
  await who.expectRights((api) => api.feedback.response({ activityId, number: theirs }), { ...staff, assistant: 404 })
  const fresh = async () => (await s.answer({ id: activityId } as never, who.student, { [pace]: 'a' })).number
  await who.expectRights(async (api) => api.feedback.deleteResponse({ activityId, number: await fresh() }), editing)

  await s.db.updateTable('feedbacks').set({ shows_analysis: true }).execute()
  await who.expectRights((api) => api.feedback.analysis({ activityId }), reading)
})

test('any other activity is not found', async () => {
  const other = await s.make.page({ section_id: s.section.id })
  const at = { activityId: other.id }
  await who.expectRights((api) => api.feedback.home(at), nobody)
  await who.expectRights((api) => api.feedback.form(at), nobody)
  await who.expectRights((api) => api.feedback.questions(at), nobody)
  await who.expectRights((api) => api.feedback.analysis(at), nobody)
  await who.expectRights((api) => api.feedback.responses(at), nobody)
  await who.expectRights((_, person) => s.t.http(person).get(`/activities/${other.id}/feedback/export`), nobody)
})
