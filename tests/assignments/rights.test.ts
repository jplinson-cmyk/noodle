import { beforeEach, expect, test } from 'vitest'
import { FORM_OPTIONS } from '../../shared/advanced-grading.ts'
import { type Everybody, makeKit, type Outcome, type Role } from '../kit/index.ts'

type Kit = Awaited<ReturnType<typeof makeKit>>
let t: Kit
let who: Everybody
let activityId: number
let courseId: number
/** Sent work of `student`, who is in the group of the assistant, and of `otherStudent`, who is not. */
let mine: number
let theirs: number

beforeEach(async () => {
  t = await makeKit()
  const course = await t.make.course()
  courseId = course.id
  who = await t.everybody(course)
  const activity = await t.make.assignment({ course_id: course.id, group_mode: 'separate' }, { accepts_text: true, offline_worksheet: true, workflow: true, allocation: true })
  activityId = activity.id
  const sent = (user: { id: number }) => t.make.submission({ activity_id: activityId, user_id: user.id, status: 'submitted' })
  mine = (await sent(who.student)).id
  theirs = (await sent(who.otherStudent)).id
})

type Table = Record<Role, Outcome>
const reading: Table = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' }
const staff: Table = { ...reading, student: 403, otherStudent: 403 }
const teaching: Table = { ...staff, assistant: 403 }
/** Only students hand in. */
const students: Table = { ...reading, assistant: 403, teacher: 403, manager: 403, administrator: 403 }

test('who opens the page and hands in', async () => {
  await who.expectRights((api) => api.assignments.home({ activityId }), reading)
  await t.db.deleteFrom('submissions').execute()
  const work = { activityId, body: 'Text', uploads: [], statement: false }
  await who.expectRights((api) => api.assignments.save(work), students)
  await who.expectRights((api) => api.assignments.removeWork({ activityId }), students)
  await who.expectRights(async (api) => {
    await api.assignments.save(work)
    await api.assignments.submit({ activityId, statement: false })
  }, students)
  // What was sent is not sent twice.
  await who.expectRights((api) => api.assignments.submit({ activityId, statement: false }), { ...students, student: 403, otherStudent: 403 })
  await who.expectRights((api) => api.assignments.sendNewer({ ...work, keep: [] }), students)
})

test('one file of the own draft', async () => {
  await t.db.updateTable('submissions').set({ status: 'draft' }).execute()
  const file = await t.make.file({ attachable_type: 'submission', attachable_id: mine, collection: 'work', uploaded_by: who.student.id })
  await who.expectRights((api) => api.assignments.removeFile({ activityId, fileId: file.id }), { ...students, otherStudent: 404 })
})

test('comments under the work of one student', async () => {
  const inside: Table = { ...reading, otherStudent: 404 }
  await who.expectRights((api) => api.assignments.comments({ submissionId: mine }), inside)
  await who.expectRights((api) => api.assignments.comment({ submissionId: mine, body: 'Hello' }), inside)
  // The assistant has no part in the other group.
  await who.expectRights((api) => api.assignments.comments({ submissionId: theirs }), { ...reading, student: 404, assistant: 404 })
})

test('the list and what is done from it', async () => {
  const scope = { activityId, group: null, left: false }
  const list = { ...scope, show: 'all', allocated: '', first: '', last: '', sort: 'name', dir: 'asc', page: 1, perPage: 10 } as const
  const keys = [String(who.student.id)]
  await who.expectRights((api) => api.assignments.header({ activityId }), staff)
  await who.expectRights((api) => api.assignments.list(list), staff)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys, action: { do: 'lock' } }), staff)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys: null, action: { do: 'unlock' } }), staff)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys, action: { do: 'state', state: 'in_marking' } }), staff)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys, action: { do: 'state', state: 'in_review' } }), teaching)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys, action: { do: 'marker', markerId: null } }), teaching)
  await who.expectRights((api) => api.assignments.extend({ ...scope, keys, until: null }), staff)
  await who.expectRights((api) => api.assignments.saveQuick({ ...scope, typed: {} }), staff)
  await who.expectRights(async (api, person) => {
    const upload = person ? await t.http(person).upload('grades.csv', 'Identifier,Grade,Feedback comments,Check (do not change)\n') : 'x'
    return api.assignments.importWorksheet({ ...scope, upload })
  }, staff)
  await who.expectRights((api) => api.assignments.change({ ...scope, keys, action: { do: 'draft' } }), staff)
  // Students of another group are not in the list of the assistant.
  const seen = await t.as(who.assistant).assignments.list(list)
  expect([seen.rows.map((row) => row.name), seen.groups.options, seen.teaches]).toEqual([['Stella Student'], [{ id: who.group.id, name: 'Group A' }], false])
})

test('downloads', async () => {
  const get = (what: string) => who.expectRights((_, person) => t.http(person).get(`/activities/${activityId}/submissions/${what}`), staff)
  await get('download')
  await get('download?feedback=1')
  await get('worksheet')
})

test('releasing and showing names', async () => {
  await t.db.updateTable('assignments').set({ workflow: false }).execute()
  await who.expectRights((api) => api.assignments.release({ activityId }), teaching)
  await t.db.updateTable('assignments').set({ blind: true }).execute()
  // The second one finds nothing left to show.
  await who.expectRights((api) => api.assignments.revealNames({ activityId }), { ...teaching, manager: 404, administrator: 404 })
})

test('the page of one student', async () => {
  const mark = { points: 5, feedback: '', uploads: [], picks: {}, state: 'in_marking' as const, wholeGroup: true }
  const unread = { activityId, key: String(who.otherStudent.id) }
  // Students read their own work on their own page, never here.
  await who.expectRights((api) => api.assignments.grader({ target: { submissionId: mine }, show: 'all' }), { ...staff, otherStudent: 403 })
  await who.expectRights((api) => api.assignments.grader({ target: unread, show: 'all' }), { ...staff, assistant: 404 })
  await who.expectRights((api) => api.assignments.mark({ target: { submissionId: mine }, ...mark }), staff)
  await who.expectRights((api) => api.assignments.mark({ target: { submissionId: theirs }, ...mark }), { ...staff, assistant: 404 })
  const file = await t.make.file({ attachable_type: 'submission', attachable_id: mine, collection: 'feedback', uploaded_by: who.teacher.id })
  await who.expectRights((api) => api.assignments.removeFeedbackFile({ target: { submissionId: mine }, fileId: file.id }), {
    ...staff,
    teacher: 404,
    manager: 404,
    administrator: 404,
  })
  await who.expectRights((api) => api.assignments.returnWork({ submissionId: mine, note: 'Again', until: null }), { ...staff, teacher: 400, manager: 400, administrator: 400 })
})

test('pages of teachers', async () => {
  const form = { activityId, name: 'Form', status: 'ready' as const, options: FORM_OPTIONS, comments: [] }
  const level = (points: number) => ({ points, body: 'Level' })
  await who.expectRights((api) => api.assignments.settingsForm({ courseId, activityId }), teaching)
  await who.expectRights((api) => api.assignments.settingsForm({ courseId, activityId: null }), teaching)
  await who.expectRights((api) => api.assignments.gradingForm({ activityId }), teaching)
  await who.expectRights((api) => api.assignments.setMethod({ activityId, method: 'guide' }), teaching)
  await who.expectRights((api) => api.assignments.saveRubric({ ...form, criteria: [{ title: 'One', levels: [level(0), level(1)] }] }), teaching)
  await who.expectRights((api) => api.assignments.saveGuide({ ...form, criteria: [{ title: 'One', max_points: 5 }] }), teaching)
  await who.expectRights((api) => api.assignments.overrides({ activityId, kind: 'user' }), teaching)
  const override = { activityId, kind: 'user', id: null, who: who.student.id, opens_at: null, due_at: null, closes_at: null, max_attempts: 2 } as const
  await who.expectRights((api) => api.assignments.saveOverride(override), { ...teaching, manager: 400, administrator: 400 })
  const { id } = await t.db.selectFrom('assignment_overrides').select('id').executeTakeFirstOrThrow()
  await who.expectRights((api) => api.assignments.deleteOverride({ activityId, id }), { ...teaching, manager: 404, administrator: 404 })
})
