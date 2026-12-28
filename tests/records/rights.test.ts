import { beforeEach, expect, test } from 'vitest'
import { key, makeScene, type Scene } from './scene.ts'

let s: Scene
let e: Awaited<ReturnType<Scene['t']['everybody']>>
let birds: { id: number }
let entry: { activityId: number; id: number }

const closed = { guest: 'login', stranger: 404 } as const
const all = { ...closed, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const staff = { ...all, student: 403, otherStudent: 403 } as const
const teachers = { ...staff, assistant: 403 } as const
/** The entry belongs to the group of the first student and the assistant. */
const inGroup = { ...all, otherStudent: 404 } as const

beforeEach(async () => {
  s = await makeScene()
  e = await s.t.everybody(s.course)
  birds = await s.database({ allows_comments: true })
  const name = await s.field(birds, 'Name')
  entry = { activityId: birds.id, id: await s.add(e.student, birds, { [key(name)]: 'Wren' }) }
})

test('reading and adding', async () => {
  const here = { activityId: birds.id }
  await e.expectRights((api) => api.records.list(here), all)
  await e.expectRights((api) => api.records.single(entry), inGroup)
  await e.expectRights((api) => api.records.single({ ...here, id: null }), all)
  await e.expectRights((api) => api.records.form({ ...here, id: null }), all)
  await e.expectRights(async (api) => api.records.save({ ...here, id: null, entry: await s.form(birds) }), all)
  expect(await s.t.db.selectFrom('records').select('id').execute()).toHaveLength(7)
})

test('changing an entry, its comments and its approval', async () => {
  await e.expectRights((api) => api.records.form(entry), inGroup)
  await e.expectRights(async (api) => api.records.save({ ...entry, entry: await s.form(birds, {}, e.group.id) }), inGroup)
  await e.expectRights((api) => api.records.approve({ activityId: birds.id, ids: [entry.id], on: true }), staff)
  await e.expectRights((api) => api.records.comment({ ...entry, body: 'Nice' }), inGroup)

  const theirs = (user: { id: number }) => async () => (await s.t.make.recordComment({ record_id: entry.id, user_id: user.id })).id
  const remove = (comment: () => Promise<number>) => async (api: ReturnType<typeof s.t.as>) => api.records.removeComment({ ...entry, commentId: await comment() })
  await e.expectRights(remove(theirs(e.teacher)), { ...inGroup, student: 403 })
  await e.expectRights(remove(theirs(e.student)), inGroup)
})

test('deleting an entry', async () => {
  const another = async () => (await s.t.make.record({ activity_id: birds.id, user_id: e.student.id, group_id: e.group.id })).id
  await e.expectRights(async (api) => api.records.remove({ activityId: birds.id, ids: [await another()] }), inGroup)
  const forAll = async () => (await s.t.make.record({ activity_id: birds.id, user_id: e.student.id, group_id: null })).id
  await e.expectRights(async (api) => api.records.remove({ activityId: birds.id, ids: [await forAll()] }), { ...inGroup, otherStudent: 403 })
})

test('setting it up is for teachers', async () => {
  const here = { activityId: birds.id }
  const field = async () => (await s.field(birds, `Field ${Math.random()}`)).id
  await e.expectRights((api) => api.records.fields(here), teachers)
  await e.expectRights((api) => api.records.saveField({ ...here, fieldId: null, field: { type: 'text', name: `New ${Math.random()}`, choices: null } }), teachers)
  await e.expectRights(async (api) => api.records.moveField({ ...here, fieldId: await field(), by: -1 }), teachers)
  await e.expectRights(async (api) => api.records.removeField({ ...here, fieldId: await field() }), teachers)
  await e.expectRights((api) => api.records.saveSorting({ ...here, sort_by: 'author', sort_descending: false }), teachers)
  await e.expectRights((api) => api.records.templates(here), teachers)
  await e.expectRights((api) => api.records.saveTemplates({ ...here, list_template: 'x', single_template: null }), teachers)
  await e.expectRights((api) => api.records.presets(here), teachers)
  await e.expectRights((api) => api.records.usePreset({ ...here, preset: 'gallery' }), teachers)
  const preset = JSON.stringify({ format: 'noodle-database-1', fields: [{ type: 'text', name: 'Name' }] })
  await e.expectRights(async (api, person) => api.records.usePresetFile({ ...here, preset: person ? await s.t.http(person).upload('p.json', preset) : '' }), teachers)
  await e.expectRights((_, person) => s.t.http(person).get(`/activities/${birds.id}/database/presets/download`), teachers)
})

test('the spreadsheet is for teachers and assistants', async () => {
  const here = { activityId: birds.id }
  await e.expectRights((api) => api.records.importForm(here), staff)
  await e.expectRights(async (api, person) => api.records.importRows({ ...here, csv: person ? await s.t.http(person).upload('a.csv', 'Name\nOwl\n') : '', group: null }), staff)
  await e.expectRights((_, person) => s.t.http(person).get(`/activities/${birds.id}/database/entries/export`), staff)
})

test('a closed database takes entries of staff only', async () => {
  await s.t.db
    .updateTable('activities')
    .set({ closes_at: new Date(Date.now() - 3_600_000) })
    .where('id', '=', birds.id)
    .execute()
  await e.expectRights(async (api) => api.records.save({ activityId: birds.id, id: null, entry: await s.form(birds) }), { ...staff })
  await e.expectRights((api) => api.records.form(entry), { ...inGroup, student: 403 })
})

test('an entry that waits is seen by its author and staff', async () => {
  await s.set(birds, { needs_approval: true })
  await s.t.db.updateTable('records').set({ is_approved: false, group_id: null }).where('id', '=', entry.id).execute()
  await e.expectRights((api) => api.records.single(entry), inGroup)
})

test('another activity, a hidden one and nonsense are no database', async () => {
  const wiki = await s.t.make.wiki({ course_id: s.course.id })
  for (const activityId of [wiki.id, 1]) await expect(s.t.as(e.teacher).records.list({ activityId })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await s.t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', birds.id).execute()
  await expect(s.t.as(e.student).records.list({ activityId: birds.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  // What somebody types in the address counts as nothing.
  const odd = { sort: 7, dir: 'x', page: -1, group: 'a', filters: 'b', search: null } as never
  expect(await s.t.as(e.teacher).records.list({ activityId: birds.id, ...(odd as object) })).toMatchObject({ page: 1, sort: 'added', dir: 'asc' })
})
