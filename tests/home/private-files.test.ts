import { readdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { eraseAccount } from '../../server/modules/accounts/erase.ts'
import { ownData } from '../../server/modules/home/own-data.ts'
import { activityVisited } from '../../server/modules/home/visits.ts'
import { privateQuotaMb } from '../../shared/home.ts'
import { type Kit, makeKit, type Row } from '../kit/index.ts'

let t: Kit
let me: Row<'users'>
beforeEach(async () => {
  t = await makeKit()
  me = await t.make.user()
})

const pdf = '%PDF-1.4\nnotes'
const home = (user = me) => t.as(user).home
const add = async (folderId: number | null, ...names: string[]) => {
  const uploads: string[] = []
  for (const name of names) uploads.push(await t.http(me).upload(name, pdf))
  return home().addFiles({ folderId, uploads })
}
const folder = async (name: string, parentId: number | null = null) => {
  await home().createFolder({ parentId, name })
  return (await home().privateFiles()).folders.find((one) => one.name === name)?.id ?? 0
}
const places = async () => Object.fromEntries((await home().privateFiles()).files.map((file) => [file.name, file.folderId]))
const fileId = async (name: string) => (await home().privateFiles()).files.find((file) => file.name === name)?.id ?? 0
const notFound = { code: 'NOT_FOUND' }

test('deleting a folder while another window puts something in it breaks nothing', async () => {
  const broke: string[] = []
  for (let round = 0; round < 8; round++) {
    const parentId = await folder(`Round ${round}`)
    const upload = await t.http(me).upload('a.pdf', pdf)
    const done = await Promise.allSettled([
      home().deleteItem({ kind: 'folder', id: parentId }),
      home().createFolder({ parentId, name: 'Inside' }),
      home().addFiles({ folderId: parentId, uploads: [upload] }),
    ])
    for (const one of done) if (one.status === 'rejected' && one.reason.code !== 'NOT_FOUND') broke.push(one.reason.message)
  }
  expect(broke).toEqual([])
})

test('nobody else reaches a file or a folder by its number', async () => {
  const all = await t.everybody(await t.make.course())
  me = all.student
  const [box, other] = [await folder('Box'), await folder('Other')]
  await add(null, 'a.pdf')
  const id = await fileId('a.pdf')
  const nobody = { guest: 'login', stranger: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const
  for (const call of [
    (api: ReturnType<Kit['as']>) => api.home.createFolder({ parentId: box, name: 'x' }),
    (api: ReturnType<Kit['as']>) => api.home.addFiles({ folderId: box, uploads: ['none'] }),
    (api: ReturnType<Kit['as']>) => api.home.renameItem({ kind: 'file', id, name: 'b' }),
    (api: ReturnType<Kit['as']>) => api.home.moveItem({ kind: 'folder', id: other, into: box }),
    (api: ReturnType<Kit['as']>) => api.home.moveItem({ kind: 'file', id, into: box }),
    (api: ReturnType<Kit['as']>) => api.home.deleteItem({ kind: 'file', id }),
  ])
    await all.expectRights(call, { ...nobody, student: 'ok' })
})

test('files and folders are added, moved, renamed and deleted', async () => {
  const term = await folder('Term 1')
  expect(await add(term, 'notes.pdf')).toEqual({ added: 1, refused: [] })
  const inside = await folder('Inside', term)
  expect((await home().privateFiles()).folders).toMatchObject([
    { id: inside, parentId: term },
    { id: term, parentId: null },
  ])

  // The ending stays.
  const id = await fileId('notes.pdf')
  await home().renameItem({ kind: 'file', id, name: 'essay' })
  await home().renameItem({ kind: 'folder', id: term, name: 'Term 2' })
  expect(await places()).toEqual({ 'essay.pdf': term })
  await home().moveItem({ kind: 'file', id, into: null })
  expect(await places()).toEqual({ 'essay.pdf': null })

  await expect(home().moveItem({ kind: 'folder', id: term, into: inside })).rejects.toThrow('A folder cannot go inside itself.')
  await expect(home().moveItem({ kind: 'folder', id: term, into: term })).rejects.toThrow('A folder cannot go inside itself.')
  await home().moveItem({ kind: 'file', id, into: inside })
  await add(null, 'top.pdf')
  await home().deleteItem({ kind: 'folder', id: term })
  expect(await home().privateFiles()).toMatchObject({ folders: [], files: [{ name: 'top.pdf' }] })
  expect(readdirSync(path.join(config.storage, 'files'))).toHaveLength(1)
  await home().deleteItem({ kind: 'file', id: await fileId('top.pdf') })
  expect((await home().privateFiles()).used).toBe('0')
  expect(readdirSync(path.join(config.storage, 'files'))).toHaveLength(0)
})

test('two moves at once cannot put two folders inside each other', async () => {
  const [a, b] = [await folder('A'), await folder('B')]
  await Promise.allSettled([home().moveItem({ kind: 'folder', id: a, into: b }), home().moveItem({ kind: 'folder', id: b, into: a })])
  const parents = (await home().privateFiles()).folders.map((one) => one.parentId)
  expect(parents.filter((parent) => parent !== null)).toHaveLength(1)
})

test('names cannot leave their folder', async () => {
  for (const name of ['../up', 'a\\b', '..', ' . ', 'a\nb', ' ']) await expect(home().createFolder({ parentId: null, name })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('nobody else reaches them, not even an administrator', async () => {
  await add(null, 'diary.pdf')
  const [file, own] = [await fileId('diary.pdf'), await folder('Mine')]
  expect((await t.http(me).get(`/files/${file}`)).statusCode).toBe(200)
  for (const other of [await t.make.user(), await t.make.administrator()]) {
    expect((await t.http(other).get(`/files/${file}`)).statusCode).toBe(404)
    expect(await home(other).privateFiles()).toMatchObject({ folders: [], files: [] })
    const calls = [
      () => home(other).deleteItem({ kind: 'file', id: file }),
      () => home(other).renameItem({ kind: 'file', id: file, name: 'x' }),
      () => home(other).moveItem({ kind: 'file', id: file, into: null }),
      () => home(other).deleteItem({ kind: 'folder', id: own }),
      () => home(other).renameItem({ kind: 'folder', id: own, name: 'x' }),
      () => home(other).createFolder({ parentId: own, name: 'x' }),
    ]
    for (const call of calls) await expect(call()).rejects.toMatchObject(notFound)
    const theirs = await t.make.privateFolder({ user_id: other.id })
    await expect(home().moveItem({ kind: 'file', id: file, into: theirs.id })).rejects.toMatchObject(notFound)
  }
  // A file somewhere else is not reached through here.
  const elsewhere = await t.make.file({ attachable_type: 'user', attachable_id: me.id, collection: 'avatar' })
  await expect(home().deleteItem({ kind: 'file', id: elsewhere.id })).rejects.toMatchObject(notFound)
})

test('one refused file does not stop the others, and there is a limit for all together', async () => {
  await t.make.file({ attachable_type: 'user', attachable_id: me.id, collection: 'private', name: 'big.pdf', size: privateQuotaMb * 1024 ** 2 - 40 })
  const uploads = [
    await t.http(me).upload('one.pdf', pdf),
    await t.http(me).upload('huge.pdf', `${pdf}${'x'.repeat(100)}`),
    await t.http(me).upload('two.pdf', pdf),
    await t.http(me).upload('three.pdf', pdf),
  ]
  const full = (name: string) => `${name} does not fit in your 100 MB.`
  expect(await home().addFiles({ folderId: null, uploads })).toEqual({ added: 2, refused: [full('huge.pdf'), full('three.pdf')] })
  expect(Object.keys(await places())).toEqual(['big.pdf', 'one.pdf', 'two.pdf'])
})

test('the way of showing them is remembered', async () => {
  expect((await home().privateFiles()).display).toBe('icons')
  await home().chooseDisplay({ display: 'tree' })
  expect((await home().privateFiles()).display).toBe('tree')
  await expect(home().chooseDisplay({ display: 'pie' as 'tree' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('everything downloads as one ZIP file with its folders', async () => {
  await add(await folder('Term 1'), 'notes.pdf')
  await add(null, 'notes.pdf', 'notes.pdf')
  const answer = await t.http(me).get('/user/files/download')
  expect(answer.headers['content-disposition']).toContain('private-files.zip')
  const names = [...answer.rawPayload.toString('latin1').matchAll(/PK\x01\x02.{42}(files\/[^\x00-\x1f]*?\.pdf)/gs)].map((found) => found[1])
  expect(new Set(names).size).toBe(3)
  expect(names).toEqual(expect.arrayContaining(['files/Term 1/notes.pdf', 'files/notes.pdf']))
  expect((await t.http(null).get('/user/files/download')).headers.location).toMatch(/^\/login/)
})

test('own data holds what is only theirs, and erasing leaves none of it', async () => {
  const course = await t.make.course({ title: 'Marine biology' })
  await t.make.enrolment({ course_id: course.id, user_id: me.id, role: 'teacher' })
  await add(await folder('Term 1'), 'notes.pdf')
  await home().addBlock({ type: 'text' })
  await home().chooseCourses({ sort: 'title' })
  await home().flagCourse({ courseId: course.id, starred: true })
  await activityVisited(await t.ctxOf(me), await t.make.page({ course_id: course.id, title: 'Tides' }))
  await t.make.calendarEvent({ user_id: me.id, title: 'Dentist' })
  await t.make.calendarEvent({ user_id: me.id, type: 'course', course_id: course.id, title: 'Excursion' })
  const calendar = await t.make.calendarSubscription({ user_id: me.id, name: 'Work' })
  await t.make.calendarEvent({ user_id: me.id, title: 'Meeting', subscription_id: calendar.id })
  const other = await t.make.calendarEvent({ title: 'Not mine' })

  expect(await ownData(t.ctx, me.id)).toMatchObject({
    calendar_events: [{ title: 'Dentist' }, { title: 'Excursion', course: 'Marine biology' }],
    imported_calendars: [{ name: 'Work' }],
    courses_on_dashboard: [{ course: 'Marine biology', starred: true }],
    recently_opened: [{ activity: 'Tides' }],
    private_files: [{ name: 'files/Term 1/notes.pdf' }],
  })

  await eraseAccount(t.ctx, me.id)
  for (const table of [
    'dashboard_blocks',
    'user_preferences',
    'course_user_flags',
    'recent_items',
    'private_folders',
    'private_folder_files',
    'files',
    'calendar_subscriptions',
  ] as const) {
    expect([table, await t.db.selectFrom(table).selectAll().execute()]).toEqual([table, []])
  }
  expect((await t.db.selectFrom('calendar_events').select('title').orderBy('id').execute()).map((row) => row.title)).toEqual(['Excursion', other.title])
})
