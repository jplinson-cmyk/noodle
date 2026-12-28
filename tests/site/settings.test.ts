import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { defaults, type Settings, settings } from '../../server/core/settings.ts'
import { settingsPages } from '../../shared/settings-pages.ts'
import { type Api, type Kit, makeKit, type Row } from '../kit/index.ts'
import { adminOnly, queries, wrong } from './scene.ts'

let t: Kit
let admin: Row<'users'>
let api: Api
beforeEach(async () => {
  t = await makeKit()
  admin = await t.make.administrator({ timezone: 'Europe/Paris' })
  api = t.as(admin)
})
const now = () => settings.all({ ...t.ctx, memo: new Map() })
const changes = async () => (await t.db.selectFrom('audit_events').select('data').where('name', '=', 'settings.changed').orderBy('id').execute()).map((row) => row.data)

test('only an administrator opens or saves settings', async () => {
  const who = await t.everybody(await t.make.course())
  await who.expectRights((api) => api.site.settings({ page: 'site' }), adminOnly)
  await who.expectRights((api) => api.site.saveSettings({ page: 'site', values: { site_name: 'Ours' } }), adminOnly)
  await who.expectRights((api) => api.site.removePicture({ key: 'logo' }), adminOnly)
  for (const page of ['nonsense', 'constructor']) {
    await expect(api.site.settings({ page })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(api.site.saveSettings({ page, values: {} })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  }
})

test.each(Object.keys(settingsPages(1)))('the page %s opens and takes back what it showed', async (page) => {
  const { values, starts, serverMb } = await api.site.settings({ page })
  expect(Object.keys(starts)).toEqual(Object.keys(settingsPages(serverMb)[page]?.fields ?? {}))
  await api.site.saveSettings({ page, values })
  expect(await now()).toEqual({ ...defaults, max_upload_mb: Math.min(defaults.max_upload_mb, serverMb) })
  // A start value is a choice too once it was saved.
  const kept = Object.keys(values).filter((key) => settingsPages(serverMb)[page]?.fields[key as keyof Settings]?.type !== 'image')
  expect((await t.db.selectFrom('settings').select('key').execute()).map((row) => row.key).sort()).toEqual(kept.sort())
  expect(await changes()).toEqual([])
})

test('fields of other pages and unknown ones are left alone', async () => {
  await api.site.saveSettings({ page: 'site', values: { site_name: 'Ours', registration_open: true, nonsense: 1, logo: 'site/x.png' } })
  expect(await now()).toEqual({ ...defaults, site_name: 'Ours' })
  // As after a search that found one field.
  await api.site.saveSettings({ page: 'security', values: { force_login: true } })
  expect(await now()).toEqual({ ...defaults, site_name: 'Ours', force_login: true })
})

test('values keep their type, and each change is logged once', async () => {
  await api.site.saveSettings({ page: 'maintenance', values: { maintenance_mode: false, maintenance_message: '  Back at noon.  ', maintenance_announce_at: '2027-07-01T12:00' } })
  await api.site.saveSettings({ page: 'front-page', values: { front_items_guest: ['search', null, 'search'], front_category_depth: '3' } })
  expect(await now()).toEqual({
    ...defaults,
    maintenance_message: 'Back at noon.',
    maintenance_announce_at: '2027-07-01T10:00:00.000Z',
    front_items_guest: ['search'],
    front_category_depth: 3,
  })
  expect(await changes()).toHaveLength(4)
  expect((await api.site.settings({ page: 'maintenance' })).values.maintenance_announce_at).toBe('2027-07-01T12:00')

  await api.site.saveSettings({ page: 'maintenance', values: { maintenance_announce_at: '' } })
  expect((await now()).maintenance_announce_at).toBeNull()
})

test('what does not fit is refused as a whole and named at its field', async () => {
  expect(await wrong(api.site.saveSettings({ page: 'site', values: { site_name: ' ', support_email: 'nobody', max_upload_mb: 5 } }))).toEqual({
    site_name: 'Fill in a name.',
    support_email: 'This is not an email address.',
  })
  expect(await wrong(api.site.saveSettings({ page: 'navigation', values: { custom_menu: [{ label: 'x', url: 'javascript:alert(1)' }] } }))).toEqual({
    'custom_menu.0.url': 'Use a full web address, or start with / for a page of this site.',
  })
  expect(await wrong(api.site.saveSettings({ page: 'maintenance', values: { maintenance_mode: true, maintenance_announce_at: 'soon' } }))).toHaveProperty('maintenance_announce_at')
  expect(await wrong(api.site.saveSettings({ page: 'site', values: { max_upload_mb: config.maxUploadMb + 1 } }))).toHaveProperty('max_upload_mb')
  expect(await now()).toEqual(defaults)
})

test('the category for new courses has to exist', async () => {
  const biology = await t.make.category({ name: 'Biology' })
  await api.site.saveSettings({ page: 'course-defaults', values: { course_default_category: String(biology.id) } })
  expect((await now()).course_default_category).toBe(biology.id)
  expect((await api.site.settings({ page: 'course-defaults' })).categories).toEqual([{ value: biology.id, label: 'Biology' }])
  expect(await wrong(api.site.saveSettings({ page: 'course-defaults', values: { course_default_category: biology.id + 1 } }))).toEqual({
    course_default_category: 'Choose a category.',
  })
})

test('pictures are stored, shown to visitors, replaced and removed', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const folder = path.join(config.storage, 'site')
  const http = t.http(admin)
  const save = async (name: string, content: string | Buffer) => api.site.saveSettings({ page: 'logos', values: { logo: await http.upload(name, content), favicon: null } })
  const picture = async () => (await api.site.settings({ page: 'logos' })).pictures

  expect(await wrong(save('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'))).toHaveProperty('logo')
  expect(await wrong(save('logo.png', 'no picture'))).toHaveProperty('logo')
  expect(await wrong(save('logo.png', Buffer.concat([png, Buffer.alloc(1024 * 1024)])))).toHaveProperty('logo')
  expect(await picture()).toEqual({ logo: null, logo_compact: null, favicon: null })

  await save('logo.png', png)
  const first = (await picture()).logo as string
  const answer = await t.http(null).get(first)
  expect([answer.statusCode, answer.headers['content-type'], answer.headers['x-content-type-options']]).toEqual([200, 'image/png', 'nosniff'])
  await save('logo.png', png)
  expect((await picture()).logo).not.toBe(first)
  expect(readdirSync(folder)).toHaveLength(1)

  await api.site.removePicture({ key: 'logo' })
  expect((await picture()).logo).toBeNull()
  expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([])
  await expect(api.site.removePicture({ key: 'site_name' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('changes are told in words, and names are looked up once', async () => {
  const biology = await t.make.category({ name: 'Biology' })
  const who = await t.everybody(await t.make.course())
  await who.expectRights((api) => api.site.changes({}), adminOnly)

  await api.site.saveSettings({ page: 'course-defaults', values: { course_default_category: biology.id, course_default_published: true } })
  await api.site.saveSettings({ page: 'maintenance', values: { maintenance_announce_at: '2027-07-01T12:00', maintenance_message: 'x'.repeat(400) } })
  await api.site.switchType({ key: 'page', on: false })
  await t.db
    .insertInto('audit_events')
    .values({ name: 'settings.changed', data: JSON.stringify({ key: 'gone', old: 1, new: [] }), created_at: new Date() })
    .execute()

  const { rows, total } = await api.site.changes({})
  expect(total).toBe(6)
  expect(rows.map(({ who, setting, old, now }) => [who, setting, old, now])).toEqual([
    ['System', 'gone', '1', 'Empty'],
    [admin.name, 'Activity types that are off', 'Empty', 'Page'],
    [admin.name, 'Announced start', 'Empty', expect.stringMatching(/^1 Jul 2027, 12:00/)],
    [admin.name, 'Message', 'Empty', `${'x'.repeat(300)}...`],
    [admin.name, 'Show new courses to students', 'No', 'Yes'],
    [admin.name, 'Category', 'Empty', 'Biology'],
  ])

  const few = await queries(() => api.site.changes({}))
  for (let i = 0; i < 30; i++) {
    const data = JSON.stringify({ key: 'course_default_category', old: biology.id, new: null })
    await t.db.insertInto('audit_events').values({ name: 'settings.changed', data, created_at: new Date() }).execute()
  }
  expect(await queries(() => api.site.changes({}))).toBe(few)
})
