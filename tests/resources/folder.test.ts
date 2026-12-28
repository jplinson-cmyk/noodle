import { strFromU8, unzipSync } from 'fflate'
import { beforeEach, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { folderPath, treeOf } from '../../shared/resources.ts'
import { makeScene, type Scene, status, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const settings = (given: Record<string, unknown> = {}) => ({ files: [], inline: false, show_expanded: true, show_download: true, ...given })
const send = (name: string, content = name) => s.t.http(s.teacher).upload(name, content)
const read = ({ id }: { id: number }, person = s.student) => s.t.as(person).resources.folder({ activityId: id })
const inside = async (activity: { id: number }) => (await read(activity, s.teacher)).files.map((file) => (file.folder ? `${file.folder}/${file.name}` : file.name))
const put = async ({ id }: { id: number }, name: string, into = '') => s.t.as(s.teacher).resources.addFiles({ activityId: id, uploads: [await send(name)], into })
const fileOf = async (activity: { id: number }, name: string) => (await read(activity, s.teacher)).files.find((file) => file.name === name)?.id ?? 0
const change = async (activity: { id: number }, name: string, to: { name: string; folder?: string }) =>
  s.t.as(s.teacher).resources.changeFile({ activityId: activity.id, fileId: await fileOf(activity, name), folder: '', ...to })

test('a teacher makes a folder and students read it', async () => {
  const activity = await s.add('folder', settings({ files: [await send('week 10.txt'), await send('Week 2.txt')] }))
  expect(await read(activity)).toEqual({
    files: [
      expect.objectContaining({ name: 'Week 2.txt', folder: null, size: '1 KB', kind: 'other', addedAt: expect.any(Date) }),
      expect.objectContaining({ name: 'week 10.txt' }),
    ],
    showExpanded: true,
    showDownload: true,
  })
  const { values } = await s.t.as(s.teacher).content.editForm({ activityId: activity.id })
  expect(values.settings).toEqual(settings())
  // Files are only added on this form, never replaced.
  await s.t.as(s.teacher).content.change({ activityId: activity.id, ...values, settings: settings({ files: [await send('week 2.txt')], show_download: false }) })
  expect(await inside(activity)).toEqual(['week 2 (2).txt', 'Week 2.txt', 'week 10.txt'])
  expect((await read(activity)).showDownload).toBe(false)
})

test('a file that a browser could run is refused, and nothing is made', async () => {
  await expect(s.add('folder', settings({ files: [await send('good.txt'), await send('page.html', '<script>1</script>')] }))).rejects.toMatchObject({
    cause: { fields: { 'settings.files': expect.any(String) } },
  })
  expect(await s.t.db.selectFrom('files').select('id').execute()).toEqual([])
  expect(await s.t.db.selectFrom('activities').select('id').execute()).toEqual([])
})

test('it stands on the course page only when it is set to', async () => {
  const [page, inline, empty] = [
    await s.add('folder', settings({ files: [await send('a.txt')] })),
    await s.add('folder', settings({ files: [await send('b.txt')], inline: true, show_expanded: false })),
    await s.add('folder', settings({ inline: true })),
  ]
  const shown = async () => (await s.t.as(s.student).resources.onCoursePage({ courseId: s.course.id })).folders
  expect(await shown()).toEqual([
    { id: inline.id, title: 'Tides', showExpanded: false, showDownload: true, files: [expect.objectContaining({ name: 'b.txt' })] },
    { id: empty.id, title: 'Tides', showExpanded: true, showDownload: true, files: [] },
  ])
  expect(page.id).toBeLessThan(inline.id)
  await s.t.db
    .updateTable('activities')
    .set({ opens_at: new Date(Date.now() + 60_000) })
    .where('id', '=', inline.id)
    .execute()
  expect((await shown()).map((folder) => folder.id)).toEqual([empty.id])
})

test('files go into sub-folders and keep their ending when renamed', async () => {
  const activity = await s.add('folder', settings())
  await put(activity, 'tides.txt', ' Week 1 / slides ')
  await put(activity, 'Tides.txt', 'Week 1/slides')
  await put(activity, 'moon.txt')
  expect(await inside(activity)).toEqual(['moon.txt', 'Week 1/slides/Tides (2).txt', 'Week 1/slides/tides.txt'])

  await change(activity, 'moon.txt', { name: ' tides.exe ', folder: 'Week 1' })
  expect(await inside(activity)).toContain('Week 1/tides.exe.txt')
  await change(activity, 'tides.exe.txt', { name: 'TIDES', folder: 'Week 1/slides' })
  expect(await inside(activity)).toContain('Week 1/slides/TIDES (3).txt')
  // Its own name is not taken by itself.
  await change(activity, 'tides.txt', { name: 'tides', folder: 'Week 1/slides' })
  expect(await inside(activity)).toContain('Week 1/slides/tides.txt')

  await s.t.as(s.teacher).resources.removeFile({ activityId: activity.id, fileId: await fileOf(activity, 'tides.txt') })
  expect(await inside(activity)).toHaveLength(2)
})

test('what is wrong with a name or a sub-folder is said', async () => {
  const activity = await s.add('folder', settings())
  const teacher = s.t.as(s.teacher).resources
  await expect(teacher.addFiles({ activityId: activity.id, uploads: [], into: '' })).rejects.toThrow('Choose a file.')
  await put(activity, 'a.txt', '1/2/3/4/5')
  await expect(put(activity, 'a.txt', '1/2/3/4/5/6')).rejects.toThrow('Use at most 5 folders inside each other.')
  await expect(put(activity, 'a.txt', 'a'.repeat(201))).rejects.toThrow('Use at most 200 characters.')
  for (const name of ['', '  ', 'a/b', 'a\\b', 'a:b', 'a?', 'a\u0007b', 'a'.repeat(201)])
    await expect(change(activity, 'a.txt', { name }), name).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('a path cannot climb out of the folder', () => {
  const paths = { '../../etc': 'etc', '/etc/': 'etc', ' . / .. ': null, 'a\\b//c': 'a/b/c', 'Week  1. / .x': 'Week 1/x', 'a\u0000b:*?"<>|': 'ab', '': null }
  for (const [typed, path] of Object.entries(paths)) expect(folderPath(typed), typed).toBe(path)
})

test('files stand in the tree of their sub-folders', () => {
  const [top, one, two] = [null, 'Week 1', 'Week 1/Slides'].map((folder, id) => ({ id, folder }))
  const tree = treeOf([top, one, two] as { id: number; folder: string | null }[])
  expect(tree.files).toEqual([top])
  expect(tree.folders.get('Week 1')?.files).toEqual([one])
  expect(tree.folders.get('Week 1')?.folders.get('Slides')?.files).toEqual([two])
})

test('everything downloads as one ZIP', async () => {
  const activity = await s.add('folder', settings({ files: [await send('a.txt', 'one')] }), { title: 'Tide tables' })
  const download = ({ id } = activity, person = s.student) => s.t.http(person).get(`/activities/${id}/files/download`)
  await put(activity, 'a.txt', 'Week 1')
  // A picture of the text beside it is no file of the folder.
  await s.t.make.file({ attachable_id: activity.id, collection: 'content', name: 'other.txt' })
  const answer = await download()
  expect(answer.headers['content-disposition']).toContain('tide-tables.zip')
  expect(Object.fromEntries(Object.entries(unzipSync(answer.rawPayload)).map(([name, bytes]) => [name, strFromU8(bytes)]))).toEqual({ 'a.txt': 'one', 'Week 1/a.txt': 'a.txt' })

  expect((await download(await s.add('folder', settings()))).statusCode).toBe(404)
  expect((await download(await s.add('folder', settings({ files: [await send('a.txt')], show_download: false })))).statusCode).toBe(404)
  expect((await download(await s.add('link', { url: 'https://example.com', display: 'auto' }))).statusCode).toBe(404)
  const members = { student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await s.expectRights((_, person) => s.t.http(person).get(`/activities/${activity.id}/files/download`), { guest: 'login', stranger: 404, ...members })
})

test('a copy has files of its own', async () => {
  const activity = await s.add('folder', settings({ files: [await send('a.txt')], show_expanded: false }))
  await put(activity, 'b.txt', 'Week 1')
  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), activity)
  expect(await inside(copy)).toEqual(['a.txt', 'Week 1/b.txt'])
  expect((await read(copy, s.teacher)).showExpanded).toBe(false)
  await s.t.as(s.teacher).resources.removeFile({ activityId: activity.id, fileId: await fileOf(activity, 'a.txt') })
  expect(await inside(copy)).toHaveLength(2)
  // Without its settings, such as after a restore that lost them, it can still be copied.
  const lost = await s.t.make.activity({ type: 'folder', course_id: s.course.id, section_id: s.section.id })
  expect(await read(await duplicateActivity(await s.t.ctxOf(s.teacher), lost), s.teacher)).toMatchObject({ files: [], showDownload: true })
})

test('only teachers change the files, and only those of this folder', async () => {
  const [activity, other] = [await s.add('folder', settings({ files: [await send('a.txt')] })), await s.add('folder', settings({ files: [await send('b.txt')] }))]
  const activityId = activity.id
  const table = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const notes = Object.fromEntries(await Promise.all([s.teacher, s.manager, s.administrator].map(async (person) => [person.id, await s.t.http(person).upload('c.txt', 'c')])))
  const own = async () => (await files.of(s.t.ctx, 'activity', activityId, 'folder')).at(-1)?.id ?? 0
  await s.expectRights((api) => api.resources.folderFiles({ activityId }), table)
  await s.expectRights((api, person) => api.resources.addFiles({ activityId, uploads: [notes[person?.id ?? 0] ?? 'nothing'], into: '' }), table)
  await s.expectRights(async (api) => api.resources.changeFile({ activityId, fileId: await own(), name: 'new', folder: '' }), table)
  await s.expectRights(async (api) => api.resources.removeFile({ activityId, fileId: await own() }), table)

  const teacher = s.t.as(s.teacher).resources
  const foreign = await fileOf(other, 'b.txt')
  await expect(teacher.removeFile({ activityId, fileId: foreign })).rejects.toMatchObject(status('NOT_FOUND'))
  await expect(teacher.changeFile({ activityId, fileId: foreign, name: 'x', folder: '' })).rejects.toMatchObject(status('NOT_FOUND'))
  await expect(teacher.folderFiles({ activityId: (await s.add('link', { url: 'https://example.com', display: 'auto' })).id })).rejects.toMatchObject(status('NOT_FOUND'))
  // Every call asks again, so a teacher who becomes an assistant stops here.
  await s.t.db.updateTable('enrolments').set({ role: 'assistant' }).where('user_id', '=', s.teacher.id).execute()
  await expect(teacher.folderFiles({ activityId })).rejects.toMatchObject(status('FORBIDDEN'))
})

test('the limit of the course counts', async () => {
  const activity = await s.add('folder', settings())
  await s.t.db.updateTable('courses').set({ max_upload_mb: 1 }).where('id', '=', s.course.id).execute()
  const uploads = [await send('large.txt', 'a'.repeat(1024 ** 2 + 1))]
  await expect(s.t.as(s.teacher).resources.addFiles({ activityId: activity.id, uploads, into: '' })).rejects.toMatchObject(
    wrong({ uploads: 'large.txt is too large. The limit is 1 MB.' }),
  )
  await expect(s.add('folder', settings({ files: uploads }))).rejects.toMatchObject(wrong({ 'settings.files': 'large.txt is too large. The limit is 1 MB.' }))
})
