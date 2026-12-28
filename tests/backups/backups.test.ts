import { existsSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { audit } from '../../server/core/audit.ts'
import { onDisk } from '../../server/core/files.ts'
import { settings } from '../../server/core/settings.ts'
import { lastRestore } from '../../server/modules/backups/restores.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { forge, pack, zipOf } from './kit.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

const backups = () => t.db.selectFrom('backups').selectAll().orderBy('id').execute()
const only = async () => {
  const [one, ...more] = await backups()
  if (!one || more.length > 0) throw new Error(`There are ${more.length + (one ? 1 : 0)} backups.`)
  return one
}
const files = (folder: string) => (existsSync(onDisk(folder)) ? readdirSync(onDisk(folder)).filter((name) => name.endsWith('.zip')) : [])
const uploads = () => (existsSync(onDisk('uploads')) ? readdirSync(onDisk('uploads')) : [])
const everything = { files: true, people: true, grades: true }
const setAuto = (keep: number) => settings.change(t.ctx, { backup_auto: true, backup_keep: keep })

test('each page and action is for the right people only', async () => {
  const course = await t.make.course()
  const { expectRights } = await t.everybody(course)
  const [plain, full] = [
    await t.make.backup({ course_id: course.id, status: 'done', options: { people: false, files: true, grades: false } as never }),
    await t.make.backup({ course_id: course.id, status: 'done', options: { people: true, files: true, grades: true } as never }),
  ]
  const site = { guest: 'login', stranger: 403, student: 403, otherStudent: 403, assistant: 403, teacher: 403, manager: 'ok', administrator: 'ok' } as const
  const ofCourse = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const source = { backupId: plain.id }

  await expectRights((api) => api.backups.list({ search: '', page: 1 }), site)
  await expectRights((api) => api.backups.restoring(), site)
  await expectRights((api) => api.backups.ofCourse({ courseId: course.id }), ofCourse)
  await expectRights(
    async (api) => {
      await api.backups.start({ courseId: course.id, files: true, people: false, grades: false })
      await t.db.deleteFrom('backups').where('status', '=', 'queued').execute()
    },
    { ...ofCourse },
  )
  // Not for a teacher: people are in it.
  const seen = { guest: 'login', stranger: 404, student: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 'ok', administrator: 'ok' } as const
  const again = async (id: number, call: Promise<unknown>) => {
    await call
    await t.db
      .insertInto('backups')
      .values({ id, course_id: course.id, status: 'done', options: JSON.stringify(everything), created_at: new Date() })
      .execute()
  }
  await expectRights((api) => again(full.id, api.backups.delete({ id: full.id })), seen)
  // Whoever may make a course gets as far as the file, and there is none here.
  for (const call of [
    (api: ReturnType<Kit['as']>) => api.backups.read(source).catch((error) => (error.code === 'BAD_REQUEST' || error.code === 'NOT_FOUND' ? null : Promise.reject(error))),
    (api: ReturnType<Kit['as']>) => api.backups.readFile({ file: 'x' }).catch((error) => (error.code === 'BAD_REQUEST' ? null : Promise.reject(error))),
    (api: ReturnType<Kit['as']>) => api.backups.forgetFile({ upload: 'x' }).catch((error) => (error.code === 'BAD_REQUEST' ? null : Promise.reject(error))),
    (api: ReturnType<Kit['as']>) =>
      api.backups
        .restore({ source: { upload: 'x' }, title: 'x', code: 'x', category_id: 1, people: false })
        .catch((error) => (error.code === 'BAD_REQUEST' ? null : Promise.reject(error))),
  ])
    await expectRights(call, site)
})

test('a teacher makes a backup of the content and never gets the people', async () => {
  const course = await t.make.course({ title: 'Pottery', code: 'POT 1' })
  const [teacher, administrator] = [await t.make.teacher(course), await t.make.administrator()]
  const mine = t.as(teacher).backups
  await t.at('2026-12-23 14:05')
  expect(await mine.ofCourse({ courseId: course.id })).toMatchObject({ canTakePeople: false, canRestore: false, backups: [] })
  await mine.start({ courseId: course.id, files: true, people: false, grades: true })
  await expect(mine.start({ courseId: course.id, files: true, people: false, grades: true })).rejects.toMatchObject({
    cause: { fields: { start: 'A backup of this course is already being made. Wait for it to finish.' } },
  })
  await t.jobs.all()
  const own = await only()
  expect(own).toMatchObject({ status: 'done', created_by: teacher.id, options: { people: false, files: true, grades: false } })
  expect(await mine.ofCourse({ courseId: course.id })).toMatchObject({ backups: [{ id: own.id, by: teacher.name, contents: 'Course only', status: 'done', canDelete: true }] })

  const answer = await t.http(teacher).get(`/backups/${own.id}/download`)
  expect([answer.statusCode, answer.headers['content-type'], answer.headers['content-disposition']]).toEqual([
    200,
    'application/zip',
    expect.stringContaining('pot-1-2026-12-23-1405.zip'),
  ])
  expect(answer.rawPayload).toEqual(await readFile(onDisk(own.path ?? '')))
  expect(await t.db.selectFrom('audit_events').select(['name', 'data']).where('name', 'like', 'backup.%').orderBy('id').execute()).toEqual([
    { name: 'backup.created', data: { people: false, files: true, grades: false } },
    { name: 'backup.downloaded', data: { people: false } },
  ])

  await expect(mine.start({ courseId: course.id, files: true, people: true, grades: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await t.as(administrator).backups.start({ courseId: course.id, ...everything })
  await t.as(administrator).backups.start({ courseId: (await t.make.course()).id, files: true, people: false, grades: true })
  await t.jobs.all()
  const [, full, elsewhere] = await backups()
  for (const backup of [full, elsewhere]) {
    expect((await t.http(teacher).get(`/backups/${backup?.id}/download`)).statusCode).toBe(404)
    await expect(mine.delete({ id: backup?.id ?? 0 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  }
  expect((await mine.ofCourse({ courseId: course.id })).backups.map((backup) => backup.id)).toEqual([own.id])

  await mine.delete({ id: own.id })
  expect(existsSync(onDisk(own.path ?? ''))).toBe(false)
  expect((await backups()).map((backup) => backup.id)).toEqual([full?.id, elsewhere?.id])
})

test('grades are a choice that only comes with people, and one that is being made cannot be deleted', async () => {
  const course = await t.make.course()
  const administrator = await t.make.administrator()
  const mine = t.as(administrator).backups
  await mine.start({ courseId: course.id, files: true, people: true, grades: false })
  await t.jobs.all()
  expect((await only()).options).toEqual({ people: true, files: true, grades: false })
  expect((await mine.list({ search: '', page: 1 })).backups[0]?.contents).toBe('Course and people, without grades')

  await t.db.updateTable('backups').set({ status: 'running' }).execute()
  const { id } = await only()
  expect((await mine.list({ search: '', page: 1 })).backups[0]).toMatchObject({ status: 'running', canDelete: false })
  await expect(mine.delete({ id })).rejects.toMatchObject({ code: 'CONFLICT' })
  // It hangs.
  await t.at(new Date(Date.now() + 61 * 60_000))
  expect((await mine.list({ search: '', page: 1 })).backups[0]?.canDelete).toBe(true)
  await mine.delete({ id })
  expect(await backups()).toEqual([])
})

test('a backup that cannot be made says so, and one that was deleted meanwhile leaves no file', async () => {
  const [course, administrator] = [await t.make.course(), await t.make.administrator()]
  await t.as(administrator).backups.start({ courseId: course.id, ...everything })
  // There is a file where the folder belongs.
  mkdirSync(config.storage, { recursive: true })
  writeFileSync(onDisk('backups'), 'x')
  await t.jobs.all().catch(() => {})
  expect(await only()).toMatchObject({ status: 'failed', error: 'The backup could not be made. The server log has the reason.' })
  await t.jobs.run('backups.course', { backupId: 999_999 })
})

test('the list is searched by the name of the course, and costs the same however long it is', async () => {
  const [pottery, music, administrator] = [
    await t.make.course({ title: 'Pottery', code: 'POT' }),
    await t.make.course({ title: 'Music', code: 'MUS' }),
    await t.make.administrator(),
  ]
  await t.db.updateTable('courses').set({ deleted_at: new Date() }).where('id', '=', music.id).execute()
  for (const course of [pottery, music]) for (let i = 0; i < 20; i++) await t.make.backup({ course_id: course.id, status: 'done', size: 1536, created_by: administrator.id })
  const list = (search: string, page = 1) => t.as(administrator).backups.list({ search, page })
  expect(await list('')).toMatchObject({ total: 40, canRestore: true })
  expect((await list('')).backups).toHaveLength(30)
  expect((await list('', 2)).backups).toHaveLength(10)
  expect(await list('potter')).toMatchObject({ total: 20 })
  expect((await list('mus')).backups[0]).toMatchObject({ title: 'Music', isDeleted: true, size: '2 KB', by: administrator.name, contents: 'Course only' })
  expect(await list('100%')).toMatchObject({ total: 0, backups: [] })
})

test('nightly backups follow the changes, and only the newest are kept', async () => {
  await t.at('2026-03-01 02:00')
  const course = await t.make.course()
  const night = async (after: number) => {
    await t.at(new Date(Date.now() + after * 3600 * 1000))
    await t.jobs.run('course-backups')
    await t.jobs.all()
  }
  await night(24)
  expect(await backups()).toEqual([])

  await setAuto(2)
  await night(24)
  const first = await only()
  expect(first).toMatchObject({ status: 'done', created_by: null, options: everything })
  // Looking at a course or saving a copy of its marks is no change.
  for (const name of ['course.viewed', 'activity.viewed', 'grades.downloaded']) await audit(t.ctx, name, { subject: ['course', course.id], courseId: course.id })
  await night(24)
  expect(await backups()).toHaveLength(1)

  for (let day = 0; day < 2; day++) {
    await audit(t.ctx, 'course.updated', { subject: ['course', course.id], courseId: course.id })
    await night(24)
  }
  const now = await backups()
  expect(now.map((backup) => backup.status)).toEqual(['done', 'done'])
  expect(now.some((backup) => backup.id === first.id)).toBe(false)
  expect(files('backups').sort()).toEqual(now.map((backup) => backup.path?.replace('backups/', '')).sort())
})

test('a row of failures never takes the last good automatic backup', async () => {
  await t.at('2026-03-10 02:00')
  await setAuto(1)
  const course = await t.make.course()
  const good = await t.make.backup({ course_id: course.id, status: 'done', created_by: null, created_at: new Date('2026-03-01T02:00:00Z') })
  const mine = await t.make.backup({ course_id: course.id, status: 'done', created_by: (await t.make.user()).id, created_at: new Date('2026-02-01T02:00:00Z') })
  for (let day = 2; day < 6; day++) await t.make.backup({ course_id: course.id, status: 'failed', created_by: null, created_at: new Date(`2026-03-0${day}T02:00:00Z`) })
  await audit(t.ctx, 'course.updated', { subject: ['course', course.id], courseId: course.id })
  mkdirSync(config.storage, { recursive: true })
  writeFileSync(onDisk('backups'), 'x')
  await t.jobs.run('course-backups')
  await t.jobs.all().catch(() => {})
  expect((await backups()).map((backup) => backup.id)).toContain(good.id)

  // The next one works: it takes the place of the good one, and what failed before it goes, too. What a person made stays.
  rmSync(onDisk('backups'))
  await t.jobs.run('course-backups')
  await t.jobs.all()
  const now = await backups()
  expect(now.map(({ id, status, created_by }) => ({ id: id === mine.id, status, auto: created_by === null }))).toEqual([
    { id: true, status: 'done', auto: false },
    { id: false, status: 'done', auto: true },
  ])
})

test('what a worker that was cut off left behind is tidied up', async () => {
  const course = await t.make.course()
  const known = await t.make.backup({ course_id: course.id, status: 'done', path: 'backups/known.zip' })
  const stuck = await t.make.backup({ course_id: course.id, status: 'running', created_at: new Date(Date.now() - 25 * 3600 * 1000) })
  mkdirSync(onDisk('backups/uploads'), { recursive: true })
  const old = new Date(Date.now() - 25 * 3600 * 1000)
  for (const name of ['known.zip', 'left.zip', 'uploads/left.zip', 'new.zip', 'uploads/new.zip']) {
    writeFileSync(onDisk(`backups/${name}`), 'x')
    if (!name.includes('new')) utimesSync(onDisk(`backups/${name}`), old, old)
  }
  await t.jobs.run('course-backups')
  expect([files('backups'), files('backups/uploads')]).toEqual([['known.zip', 'new.zip'], ['new.zip']])
  expect((await backups()).map(({ id, status }) => ({ id, status }))).toEqual([
    { id: known.id, status: 'done' },
    { id: stuck.id, status: 'failed' },
  ])
})

// ---- Restore a course

const upload = async (user: Parameters<Kit['http']>[0], file: string, name = 'pottery.zip') => t.http(user).upload(name, await readFile(file))

test('an uploaded backup becomes a new course', async () => {
  const course = await t.make.course({ title: 'Pottery', code: 'POT-1' })
  await t.make.page({ course_id: course.id, title: 'Clay' })
  await t.db.updateTable('courses').set({ deleted_at: new Date() }).where('id', '=', course.id).execute()
  const manager = await t.make.manager()
  const file = await upload(manager, await pack(t, course, { people: false }))
  const mine = t.as(manager).backups

  const { holds, values } = await mine.readFile({ file })
  expect(holds).toMatchObject({ title: 'Pottery', people: false, grades: false, activities: 1 })
  // Deleted courses keep their short name.
  expect(values).toEqual({ title: 'Pottery (restored)', code: 'POT-1-2', category_id: null, people: false })
  const source = { upload: file }
  await expect(mine.restore({ source, ...values, category_id: 99_999 })).rejects.toMatchObject({ cause: { fields: { category_id: 'Choose a category.' } } })
  const ready = { source, ...values, category_id: course.category_id }
  await expect(mine.restore({ ...ready, code: 'POT-1' })).rejects.toMatchObject({
    cause: { fields: { code: 'Another course uses this short name. Deleted courses keep theirs.' } },
  })

  await mine.restore(ready)
  expect((await mine.restoring()).last).toMatchObject({ status: 'queued', title: 'Pottery (restored)' })
  await expect(mine.restore({ ...ready, code: 'POT-1-3' })).rejects.toMatchObject({
    cause: { fields: { title: 'Another course is still being restored. Wait for it to finish.' } },
  })
  await t.jobs.all()
  const copy = await t.db.selectFrom('courses').selectAll().where('code', '=', 'POT-1-2').executeTakeFirstOrThrow()
  expect(copy).toMatchObject({ title: 'Pottery (restored)', is_published: false, category_id: course.category_id })
  expect((await mine.restoring()).last).toMatchObject({ status: 'done', course_id: copy.id, notes: { missing_people: 0, missing_files: 0, checks: 0 } })
  expect(uploads()).toEqual([])
  expect(await t.db.selectFrom('audit_events').select(['user_id', 'data']).where('name', '=', 'course.restored').execute()).toEqual([
    { user_id: manager.id, data: { title: 'Pottery (restored)', from: 'backup', people: false } },
  ])
  // It stands there for a week.
  await t.at(new Date(Date.now() + 8 * 24 * 3600 * 1000))
  expect(await lastRestore({ ...t.ctx, user: manager } as never)).toBeNull()
})

test('a backup on this site goes back into its own category', async () => {
  const [course, administrator] = [await t.make.course({ code: 'MUS' }), await t.make.administrator()]
  const mine = t.as(administrator).backups
  await mine.start({ courseId: course.id, files: true, people: false, grades: true })
  await t.jobs.all()
  const source = { backupId: (await only()).id }
  expect((await mine.restoring()).backups.map((backup) => backup.id)).toEqual([source.backupId])
  const { values } = await mine.read(source)
  expect(values).toMatchObject({ category_id: course.category_id, code: 'MUS-2' })
  await mine.restore({ source, ...values })
  await t.jobs.all()
  expect((await mine.restoring()).last?.status).toBe('done')
  // It belongs to the site, so it stays.
  expect(existsSync(onDisk((await only()).path ?? ''))).toBe(true)
})

test('other files are refused and not kept', async () => {
  const administrator = await t.make.administrator()
  const mine = t.as(administrator).backups
  const wrong = await upload(administrator, await zipOf({ 'readme.txt': 'Hello' }))
  await expect(mine.readFile({ file: wrong })).rejects.toMatchObject({ cause: { fields: { file: 'This is not a Noodle course backup.' } } })
  expect(uploads()).toEqual([])
  const note = await t.http(administrator).upload('notes.txt', 'Hello')
  await expect(mine.readFile({ file: note })).rejects.toMatchObject({ cause: { fields: { file: 'This is not a zip file. Choose a backup made by Noodle.' } } })
  await expect(mine.readFile({ file: null as never })).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  // One of somebody else is no file at all.
  const theirs = await upload(await t.make.manager(), await forge({ courses: [] }))
  await expect(mine.readFile({ file: theirs })).rejects.toMatchObject({ cause: { fields: { file: 'The file is no longer here. Choose it again.' } } })
  // Cancel takes it away.
  const own = await upload(administrator, await forge({ courses: [] }))
  const before = uploads().length
  await mine.forgetFile({ upload: own })
  expect(uploads()).toHaveLength(before - 1)
})

test('a backup that turns out to be damaged says so, and leaves no course', async () => {
  const administrator = await t.make.administrator()
  const mine = t.as(administrator).backups
  const file = await upload(administrator, await forge({ courses: [{ id: 1, title: 'x', code: 'x', format: '../x' }] }))
  const { values } = await mine.readFile({ file })
  await mine.restore({ source: { upload: file }, ...values, category_id: (await t.make.category()).id })
  await t.jobs.all()
  expect((await mine.restoring()).last).toMatchObject({ status: 'failed', error: 'This file is damaged or was changed: courses.format holds a value that is not allowed.' })
  expect(await t.db.selectFrom('courses').select('id').execute()).toEqual([])
  expect(uploads()).toEqual([])
})

test('somebody who lost the right does not get their course, and one that was cut off does not wait for ever', async () => {
  const [course, manager] = [await t.make.course(), await t.make.manager()]
  const mine = t.as(manager).backups
  await mine.start({ courseId: course.id, files: true, people: false, grades: true })
  await t.jobs.all()
  const source = { backupId: (await only()).id }
  const { values } = await mine.read(source)
  await mine.restore({ source, ...values })
  await t.db.updateTable('users').set({ site_role: 'member' }).where('id', '=', manager.id).execute()
  await t.jobs.all().catch(() => {})
  expect(await t.db.selectFrom('courses').select('id').execute()).toHaveLength(1)
  await t.db.updateTable('users').set({ site_role: 'manager' }).where('id', '=', manager.id).execute()
  expect((await mine.restoring()).last).toMatchObject({ status: 'failed', error: 'The course could not be restored. Nothing was added. The server log has the reason.' })

  await mine.restore({ source, ...values })
  await t.db.deleteFrom('pgboss.job' as never).execute()
  await t.at(new Date(Date.now() + 61 * 60_000))
  expect((await mine.restoring()).last).toMatchObject({ status: 'failed', error: 'The work was cut off. Nothing was added. Try it again.' })
  await mine.restore({ source, ...values })
  expect(config.maxUploadMb).toBe((await mine.restoring()).maxMb)
})
