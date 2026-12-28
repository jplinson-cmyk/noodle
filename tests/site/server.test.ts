import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { config } from '../../server/config.ts'
import { settings } from '../../server/core/settings.ts'
import { nextRun } from '../../server/modules/site/tasks.ts'
import { type Api, type Kit, makeKit, type Row } from '../kit/index.ts'
import { adminOnly } from './scene.ts'

// As on a site whose mail server says no.
const post = vi.hoisted(() => ({ broken: false }))
vi.mock('../../server/core/mail.ts', async (original) => {
  const real = await original<typeof import('../../server/core/mail.ts')>()
  const sendMail: typeof real.sendMail = async (...mail) => {
    if (post.broken) throw new Error(`The mail server refused it. ${'x'.repeat(600)}`)
    return real.sendMail(...mail)
  }
  return { ...real, sendMail }
})

let t: Kit
let admin: Row<'users'>
let api: Api
beforeEach(async () => {
  post.broken = false
  t = await makeKit()
  admin = await t.make.administrator({ email: 'ada@school.test' })
  api = t.as(admin)
})

describe('the test email', () => {
  test('goes only to the one who asks', async () => {
    const who = await t.everybody(await t.make.course())
    await who.expectRights((api) => api.site.mail(), adminOnly)
    await who.expectRights((api) => api.site.testMail(), adminOnly)

    await settings.change(t.ctx, { site_name: 'Our school', support_email: 'help@school.test' })
    expect(await api.site.mail()).toMatchObject({ works: false, server: null, sender: expect.stringMatching(/^Our school <.+>$/), replyTo: 'help@school.test' })
    expect((await api.site.testMail()).tone).toBe('success')
    expect((await t.mails()).at(-1)).toMatchObject({ to: 'ada@school.test', subject: 'Test email from Our school', text: expect.stringContaining('Email from Our school works.') })
  })

  test('says why it was not sent, and only sent ones count', async () => {
    post.broken = true
    const answer = await api.site.testMail()
    expect(answer.tone).toBe('danger')
    expect(answer.text).toMatch(/^It could not be sent: The mail server refused it\./)
    expect(answer.text.length).toBeLessThan(530)
    for (let i = 0; i < 6; i++) await api.site.testMail()
    post.broken = false
    for (let i = 0; i < 5; i++) await api.site.testMail()
    await expect(api.site.testMail()).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
  })
})

describe('scheduled tasks', () => {
  test('show their last and next run', async () => {
    await t.at('2026-07-01 10:07')
    const who = await t.everybody(await t.make.course())
    await who.expectRights((api) => api.site.tasks(), adminOnly)
    const before = await api.site.tasks()
    expect(before.quiet).toBe(true)
    expect(before.tasks.length).toBeGreaterThan(0)
    // A name of the program that says little is told in the words of Noodle 1.
    const named = Object.fromEntries(before.tasks.map(({ name, label }) => [name, label]))
    expect(named).toMatchObject({
      'accounts.expire-exports': 'Delete old copies of personal data',
      'old-page-views': 'Delete old log entries',
      'accounts.old-sessions': 'Old sessions',
    })
    expect(before.tasks.map((task) => task.label)).toEqual(before.tasks.map((task) => task.label).toSorted((one, other) => one.localeCompare(other)))
    const [task, other] = before.tasks as [(typeof before.tasks)[0], (typeof before.tasks)[0]]
    expect(task).toMatchObject({ label: expect.stringMatching(/^[A-Z][^-]*$/), when: expect.any(String), last: null })
    expect(task.next?.getTime()).toBeGreaterThan(Date.now())

    const minutes = (ago: number) => new Date(Date.now() - ago * 60_000)
    await t.make.scheduledRun({ task: task.name, started_at: minutes(70), finished_at: minutes(69), ok: true, output: null })
    await t.make.scheduledRun({ task: task.name, started_at: minutes(60), finished_at: minutes(59), ok: false, output: 'The disk is full.' })
    await t.make.scheduledRun({ task: other.name, started_at: minutes(1), finished_at: null, ok: null, output: null })
    const states = async () => new Map((await api.site.tasks()).tasks.map(({ name, last }) => [name, last]))
    expect((await states()).get(task.name)).toEqual({ at: minutes(60), state: 'failed', output: 'The disk is full.' })
    expect((await states()).get(other.name)?.state).toBe('running')
    expect((await api.site.tasks()).quiet).toBe(false)
    // Nothing runs that long: the PC was switched off.
    await t.at('2026-07-01 23:00')
    expect((await states()).get(other.name)?.state).toBe('cut off')
  })

  test('start now, once', async () => {
    const who = await t.everybody(await t.make.course())
    const { name } = (await api.site.tasks()).tasks[0] as { name: string }
    await who.expectRights((api) => api.site.runTask({ name }), adminOnly)
    expect(await api.site.runTask({ name })).toBe(false)
    const started = await t.db.selectFrom('audit_events').select(['user_id', 'data']).where('name', '=', 'task.started').execute()
    expect(started).toEqual([{ user_id: who.administrator.id, data: { task: name } }])
    await expect(api.site.runTask({ name: 'nonsense' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A job that nobody planned is no task.
    await expect(api.site.runTask({ name: 'mail.send' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('the next run is worked out from the plan', () => {
    const now = Date.parse('2026-07-01T10:07:30Z')
    const next = (cron: string) => nextRun(cron, now)?.toISOString().slice(5, 16) ?? null
    expect(['* * * * *', '*/5 * * * *', '7 * * * *', '30 2 * * *', '0 */6 * * *', '0 0 * * 1'].map(next)).toEqual([
      '07-01T10:08',
      '07-01T10:10',
      '07-01T11:07',
      '07-02T02:30',
      '07-01T12:00',
      null,
    ])
  })
})

describe('security checks', () => {
  const checks = async () => new Map((await api.site.checks()).map((check) => [check.key, check]))
  const statuses = async (...keys: string[]) => {
    const all = await checks()
    return keys.map((key) => all.get(key)?.status)
  }

  test('follow the settings and the accounts', async () => {
    const who = await t.everybody(await t.make.course())
    await who.expectRights((api) => api.site.checks(), adminOnly)
    expect(await statuses('https', 'mode', 'public', 'key', 'proxy', 'admins', 'password', 'registration', 'mail', 'tasks')).toEqual([
      'warning',
      'warning',
      'ok',
      'ok',
      'ok',
      'warning',
      'warning',
      'ok',
      'warning',
      'warning',
    ])
    expect((await checks()).get('admins')?.detail).toBe('2 administrators have not set it up.')
    expect((await checks()).get('password')?.detail).toMatch(/^Not enforced yet\./)

    await t.db.updateTable('users').set({ two_factor_confirmed_at: new Date() }).where('site_role', '=', 'admin').execute()
    await t.make.administrator({ suspended_at: new Date() })
    await api.site.saveSettings({ page: 'security', values: (await api.site.settings({ page: 'security' })).values })
    await api.site.saveSettings({ page: 'sign-in', values: { registration_open: true } })
    await t.make.scheduledRun({ started_at: new Date() })
    expect(await statuses('admins', 'password', 'registration', 'tasks')).toEqual(['ok', 'ok', 'warning', 'ok'])
    await api.site.saveSettings({ page: 'sign-in', values: { allowed_email_domains: 'school.test' } })
    await api.site.saveSettings({ page: 'security', values: { password_min_length: 8 } })
    expect(await statuses('registration', 'password')).toEqual(['ok', 'warning'])
    expect((await checks()).get('password')?.detail).toBe('Shortest password: 8 characters. Leaked passwords are refused.')
  })

  test('look at the backups of the whole site', async () => {
    const folder = path.join(tmpdir(), `noodle-backups-${process.pid}`)
    const backup = async () => (await checks()).get('backup')
    try {
      expect(await backup()).toMatchObject({ status: 'warning', detail: expect.stringContaining('No backup is made.') })
      config.backupFolder = folder
      expect((await backup())?.detail).toContain('cannot be reached')
      mkdirSync(folder)
      writeFileSync(path.join(folder, 'unfinished-1.zip'), '')
      expect((await backup())?.detail).toContain('There is none yet.')
      writeFileSync(path.join(folder, 'noodle-2026-07-01-101500.zip'), '')
      expect((await backup())?.detail).toMatch(/on the same disk|The last one was made on/)
      // Everything under dist is open to everybody.
      config.backupFolder = 'dist/backups'
      expect(await statuses('public')).toEqual(['critical'])
    } finally {
      config.backupFolder = null as never
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('see a web server in front that the site does not know', async () => {
    const ask = (headers?: Record<string, string>) => t.http(admin).get('/api/site.checks', { accept: 'application/json', ...headers })
    const proxy = async (headers?: Record<string, string>) => JSON.stringify((await ask(headers)).json()).includes('A web server stands in front')
    expect(await proxy()).toBe(false)
    expect(await proxy({ 'x-forwarded-for': '10.0.0.1' })).toBe(true)
    config.proxies.push('0.0.0.0/0')
    expect((await checks()).get('proxy')?.detail).toContain('anybody can pretend')
    config.proxies.length = 0
  })
})
