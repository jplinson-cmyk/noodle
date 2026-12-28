import { beforeEach, expect, test } from 'vitest'
import { settings } from '../../server/core/settings.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { adminOnly } from './scene.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

test('only people who manage the site find it', async () => {
  const who = await t.everybody(await t.make.course())
  await who.expectRights((api) => api.site.hub(), { ...adminOnly, stranger: 404, student: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 'ok' })
  await who.expectRights((api) => api.site.notices(), adminOnly)
})

test('an administrator gets every page, a manager only their own', async () => {
  const admin = await t.as(await t.make.administrator()).site.hub()
  const mine = admin.menu.filter(({ url }) => /^\/admin\/(settings\/|activity-types|audit|setting-changes|security-checks|mail|tasks)/.test(url))
  expect(mine).toHaveLength(16 + 6)
  expect(mine).toContainEqual({ tab: 'Users', group: 'Privacy and policies', label: 'Privacy settings', url: '/admin/settings/privacy', order: 90 })
  expect(mine).toContainEqual({ tab: 'Server', group: 'Server', label: 'Scheduled tasks', url: '/admin/tasks', order: 30 })
  expect(admin.menu.map((item) => item.order)).toEqual(admin.menu.map((item) => item.order).sort((one, other) => one - other))
  expect([admin.version, admin.serverMb]).toEqual([expect.stringMatching(/^\d+\.\d+\.\d+/), expect.any(Number)])

  const manager = await t.as(await t.make.manager()).site.hub()
  const urls = manager.menu.map((item) => item.url)
  expect(urls.filter((url) => mine.some((item) => item.url === url))).toEqual([])
  // Without this number the browser searches pages only.
  expect(manager.serverMb).toBeNull()
})

test('notices name what needs attention', async () => {
  const admin = await t.make.administrator()
  const titles = async () => (await t.as(admin).site.notices()).map((notice) => notice.title)
  const before = await titles()
  expect(before).toContain('Email')
  expect(before).toContain('Scheduled tasks')
  expect(before).not.toContain('Policies')

  await settings.change(t.ctx, { maintenance_mode: true })
  await t.make.dataRequest({ status: 'pending' })
  await t.make.dataRequest({ status: 'done' })
  await t.make.sitePolicy({ status: 'draft' })
  await t.make.sitePolicy({ status: 'draft' })
  await t.make.scheduledRun({ started_at: new Date() })
  const after = await t.as(admin).site.notices()
  expect(after.map((notice) => notice.title)).not.toContain('Scheduled tasks')
  expect(after[0]).toEqual({ tone: 'warning', title: 'Maintenance mode', text: 'It is on. Only administrators can use the site.', url: '/admin/settings/maintenance' })
  expect(after.slice(-2)).toEqual([
    { tone: 'info', title: 'Data requests', text: '1 data request is waiting for an answer.', url: '/admin/data-requests' },
    { tone: 'info', title: 'Policies', text: '2 policies are drafts, so nobody is asked to agree to them.', url: '/admin/policies' },
  ])
})

test('an activity type is switched off and on', async () => {
  const course = await t.make.course()
  const who = await t.everybody(course)
  await who.expectRights((api) => api.site.activityTypes(), adminOnly)
  await who.expectRights((api) => api.site.switchType({ key: 'page', on: true }), adminOnly)

  await t.make.page({ course_id: course.id })
  await t.make.page({ course_id: course.id, deleted_at: new Date() })
  const api = t.as(who.administrator)
  const page = async () => (await api.site.activityTypes()).find((type) => type.key === 'page')
  expect(await page()).toMatchObject({ label: 'Page', used: 1, on: true })
  await api.site.switchType({ key: 'page', on: false })
  expect(await page()).toMatchObject({ used: 1, on: false })
  await api.site.switchType({ key: 'page', on: true })
  expect(await page()).toMatchObject({ on: true })
  await expect(api.site.switchType({ key: 'nonsense', on: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const changes = await t.db.selectFrom('audit_events').select('data').where('name', '=', 'settings.changed').orderBy('id').execute()
  expect(changes.map((change) => change.data)).toEqual([
    { key: 'disabled_activity_types', old: [], new: ['page'] },
    { key: 'disabled_activity_types', old: ['page'], new: [] },
  ])
})

test('switches pressed at the same moment do not undo each other', async () => {
  const api = t.as(await t.make.administrator())
  const keys = ['page', 'link', 'file', 'label']
  await Promise.all(keys.map((key) => api.site.switchType({ key, on: false })))
  expect((await settings.get({ ...t.ctx, memo: new Map() }, 'disabled_activity_types')).toSorted()).toEqual(keys.toSorted())
})
