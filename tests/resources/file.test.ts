import { beforeEach, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { makeScene, png, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const contents = {
  'chart.png': png,
  'tides.pdf': '%PDF-1.4 tides',
  'sea.mp3': 'ID3 waves',
  'waves.mp4': Buffer.from('\0\0\0\x18ftypmp42', 'latin1'),
  'notes.txt': 'High and low.',
}
type Name = keyof typeof contents
const settings = (given: Record<string, unknown> = {}) => ({ file: null, display: 'auto', show_size: false, show_type: false, show_date: false, ...given })
const add = async (name: Name, given: Record<string, unknown> = {}, activity = {}) =>
  s.add('file', settings({ file: await s.t.http(s.teacher).upload(name, contents[name]), ...given }), activity)
const read = async ({ id }: { id: number }, person = s.student) => (await s.t.as(person).resources.file({ activityId: id })).shown
const open = async ({ id }: { id: number }, person = s.student) => (await s.t.http(person).get(`/activities/${id}/open`)).headers.location
const link = async ({ id }: { id: number }) =>
  (await s.t.as(s.student).content.course({ courseId: s.course.id })).sections.flatMap((section) => section.activities).find((activity) => activity.id === id)?.link

test('a file is shown when the browser can, and downloaded when it cannot', async () => {
  for (const [name, kind, display] of [
    ['chart.png', 'image', 'embed'],
    ['tides.pdf', 'pdf', 'embed'],
    ['sea.mp3', 'audio', 'embed'],
    ['waves.mp4', 'video', 'embed'],
    ['notes.txt', 'other', 'download'],
  ] as const) {
    for (const chosen of ['auto', 'embed']) {
      expect(await read(await add(name, { display: chosen })), `${name}, ${chosen}`).toMatchObject({ file: { name, kind }, display, facts: null })
    }
  }
})

test('the display setting decides where the course page leads', async () => {
  const urlOf = async (activity: { id: number }) => files.url((await read(activity)) ? ((await files.of(s.t.ctx, 'activity', activity.id))[0] as { id: number }) : { id: 0 })
  const embed = await add('tides.pdf')
  expect(await link(embed)).toEqual({ url: `/activities/${embed.id}`, isPage: true, newTab: false })
  expect(await open(embed)).toBe(`/activities/${embed.id}`)

  const cases = { download: '/download', open: '', popup: '' }
  for (const [display, ending] of Object.entries(cases)) {
    const activity = await add('tides.pdf', { display })
    expect(await link(activity), display).toEqual({ url: `/activities/${activity.id}/open`, isPage: false, newTab: display === 'popup' })
    expect(await open(activity), display).toBe((await urlOf(activity)) + ending)
  }
  await expect(add('tides.pdf', { display: 'sideways' })).rejects.toMatchObject({ cause: { fields: { 'settings.display': expect.any(String) } } })
})

test('opening a file counts as viewing it once, but not when it is shown on its own page', async () => {
  const [direct, embed] = [await add('notes.txt', {}, { completion_rule: 'viewed' }), await add('tides.pdf', {}, { completion_rule: 'viewed' })]
  for (const activity of [direct, direct, embed]) await open(activity)
  expect(await s.t.db.selectFrom('activity_completions').select(['activity_id', 'user_id']).execute()).toEqual([{ activity_id: direct.id, user_id: s.student.id }])
})

test('a new file takes the place of the old one', async () => {
  await expect(s.add('file', settings())).rejects.toMatchObject(wrong({ 'settings.file': 'Choose a file.' }))
  await expect(add('notes.txt', { file: await s.t.http(s.teacher).upload('page.html', '<html>') })).rejects.toMatchObject({
    cause: { fields: { 'settings.file': expect.any(String) } },
  })
  expect(await s.t.db.selectFrom('activities').select('id').execute()).toEqual([])

  const activity = await add('notes.txt')
  const [old] = await files.of(s.t.ctx, 'activity', activity.id)
  const change = (given: Record<string, unknown>) => s.t.as(s.teacher).content.change({ activityId: activity.id, ...s.form(settings(given)) })
  await change({ show_size: true })
  expect(await read(activity)).toMatchObject({ file: { id: old?.id }, facts: { size: '1 KB' } })
  await change({ file: await s.t.http(s.teacher).upload('tides.pdf', contents['tides.pdf']) })
  expect(await read(activity)).toMatchObject({ file: { name: 'tides.pdf' } })
  expect(await files.of(s.t.ctx, 'activity', activity.id)).toHaveLength(1)
  expect((await s.t.http(s.teacher).get(`/files/${old?.id}`)).statusCode).toBe(404)
})

test('the limit of the course counts', async () => {
  await s.t.db.updateTable('courses').set({ max_upload_mb: 1 }).where('id', '=', s.course.id).execute()
  const large = await s.t.http(s.teacher).upload('large.txt', 'a'.repeat(1024 ** 2 + 1))
  await expect(add('notes.txt', { file: large })).rejects.toMatchObject(wrong({ 'settings.file': 'large.txt is too large. The limit is 1 MB.' }))
  expect(await s.t.as(s.teacher).resources.settingsForm({ courseId: s.course.id, activityId: null })).toEqual({ maxMb: 1, files: [] })
})

test('every way to the file follows the rules of its activity', async () => {
  const activity = await add('sea.mp3', { display: 'open' })
  const [file] = await files.of(s.t.ctx, 'activity', activity.id)
  const ways = [`/files/${file?.id}`, `/files/${file?.id}/download`, `/files/${file?.id}/play`, `/activities/${activity.id}/open`]
  const answers = (person: typeof s.student | null) => Promise.all(ways.map(async (way) => (await s.t.http(person).get(way)).statusCode))
  expect(await answers(s.student)).toEqual([200, 200, 200, 302])
  expect((await s.t.http(s.student).get(`/files/${file?.id}/download`)).headers['content-disposition']).toMatch(/^attachment.*sea\.mp3/)
  expect(await answers(s.stranger)).toEqual([404, 404, 404, 404])
  expect((await s.t.http(null).get(`/files/${file?.id}/download`)).headers.location).toMatch(/^\/login/)

  const set = (values: Record<string, unknown>) => s.t.db.updateTable('activities').set(values).where('id', '=', activity.id).execute()
  await set({ opens_at: new Date(Date.now() + 60_000) })
  expect(await answers(s.student)).toEqual([403, 403, 403, 403])
  await set({ opens_at: null, is_visible: false })
  expect(await answers(s.student)).toEqual([404, 404, 404, 404])
  expect(await answers(s.assistant)).toEqual([200, 200, 200, 302])
})

test('facts about the file show only when asked for, on its page and on the course page', async () => {
  const [plain, full] = [await add('tides.pdf'), await add('tides.pdf', { show_size: true, show_type: true, show_date: true })]
  const facts = { type: 'PDF', size: '1 KB', uploadedAt: expect.any(Date) }
  expect((await read(plain))?.facts).toBeNull()
  expect((await read(full))?.facts).toEqual(facts)
  expect((await s.t.as(s.student).resources.onCoursePage({ courseId: s.course.id })).facts).toEqual([{ id: full.id, ...facts }])
})

test('an activity that lost its file says so, and can still be copied', async () => {
  const activity = await s.t.make.activity({ type: 'file', course_id: s.course.id, section_id: s.section.id })
  expect(await read(activity)).toBeNull()
  expect(await open(activity)).toBe(`/activities/${activity.id}`)
  expect(await link(activity)).toMatchObject({ isPage: true })
  expect(await read(await duplicateActivity(await s.t.ctxOf(s.teacher), activity), s.teacher)).toBeNull()
})

test('a copy has a file and settings of its own', async () => {
  const activity = await add('tides.pdf', { display: 'popup', show_type: true })
  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), activity)
  const [one, other] = [await read(activity), await read(copy)]
  expect(other).toEqual({ ...one, file: { ...one?.file, id: other?.file.id, url: other?.file.url } })
  expect(other?.file.id).not.toBe(one?.file.id)
})

test('who may read a file and its form', async () => {
  const { id } = await add('tides.pdf')
  const staff = { teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await s.expectRights((api) => api.resources.file({ activityId: id }), { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', ...staff })
  const refused = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403 } as const
  await s.expectRights((api) => api.resources.settingsForm({ courseId: s.course.id, activityId: id }), { ...refused, ...staff })
  await s.expectRights((api) => api.resources.settingsForm({ courseId: s.course.id, activityId: null }), { ...refused, ...staff })
  // A course of somebody else does not open the way to this activity.
  const elsewhere = await s.t.make.course()
  await expect(s.t.as(await s.t.make.teacher(elsewhere)).resources.settingsForm({ courseId: elsewhere.id, activityId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})
