import { hashSync } from 'bcryptjs'
import { beforeEach, expect, test, vi } from 'vitest'
import { hit } from '../../server/core/limits.ts'
import { settings } from '../../server/core/settings.ts'
import { nextStep } from '../../server/core/visit.ts'
import { type Kit, makeKit, testPassword } from '../kit/index.ts'
import { newPassword, openBrowser, twice, wrong } from './browser.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})
const failed = { email: 'These credentials do not match our records.' }
const logIn = (browser: ReturnType<typeof openBrowser>, email: string, password = testPassword, remember = false) => browser.ask((api) => api.logIn({ email, password, remember }))
const names = async () => (await t.db.selectFrom('audit_events').select('name').orderBy('id').execute()).map((event) => event.name)

test('somebody logs in and out, whatever the case of the address', async () => {
  const user = await t.make.user({ email: 'ann@noodle.test', first_login_at: null })
  const browser = openBrowser(t.db)
  expect(await logIn(browser, 'Ann@Noodle.test')).toEqual({ next: 'in' })
  expect(await browser.who()).toBe(user.id)
  expect(browser.cookies.noodle_signed_in).toBe('1')
  const row = await t.db.selectFrom('users').select(['first_login_at', 'last_login_at']).where('id', '=', user.id).executeTakeFirstOrThrow()
  expect(row.first_login_at).toEqual(row.last_login_at)
  expect(row.first_login_at).not.toBeNull()

  await browser.ask((api) => api.logOut())
  expect(await browser.who()).toBeNull()
  expect(browser.cookies).toEqual({})
  expect(await t.db.selectFrom('sessions').selectAll().execute()).toEqual([])
})

test('a password of Noodle 1 keeps working', async () => {
  const old = hashSync('Old-one-55!', 4).replace('$2b$', '$2y$')
  const user = await t.make.user({ password: old })
  const browser = openBrowser(t.db)
  expect(await wrong(logIn(browser, user.email, 'other'))).toEqual(failed)
  await logIn(browser, user.email, 'Old-one-55!')
  expect(await browser.who()).toBe(user.id)
})

test('every failure says the same, and the log does not say what was typed', async () => {
  const user = await t.make.user()
  const browser = openBrowser(t.db)
  expect(await wrong(logIn(browser, user.email, 'wrong'))).toEqual(failed)
  expect(await wrong(logIn(browser, 'nobody@noodle.test'))).toEqual(failed)
  const events = await t.db.selectFrom('audit_events').selectAll().orderBy('id').execute()
  expect(events.map(({ name, user_id, subject_id, data }) => ({ name, user_id, subject_id, data }))).toEqual([
    { name: 'user.login_failed', user_id: null, subject_id: user.id, data: null },
    { name: 'user.login_failed', user_id: null, subject_id: null, data: null },
  ])
})

test('a suspended person does not get in, and an open session ends', async () => {
  const user = await t.make.user()
  const browser = openBrowser(t.db)
  await logIn(browser, user.email)
  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', user.id).execute()
  expect(await browser.who()).toBeNull()
  expect(browser.cookies.noodle_signed_in).toBe('suspended')
  expect(await wrong(logIn(browser, user.email, 'wrong'))).toEqual(failed)
  expect(await wrong(logIn(browser, user.email))).toEqual({ email: 'This account is suspended.' })
})

test('five wrong tries close the door from one address for a quarter of an hour', async () => {
  await t.at('2026-01-05 09:00')
  const user = await t.make.user()
  const browser = openBrowser(t.db)
  for (let n = 1; n <= 5; n++) expect(await wrong(logIn(browser, user.email, `wrong-${n}`))).toEqual(failed)
  expect(await wrong(logIn(browser, user.email))).toBe('TOO_MANY_REQUESTS')
  await t.at('2026-01-05 09:16')
  await logIn(browser, user.email)
  expect(await browser.who()).toBe(user.id)
})

test('twenty tries at the same moment count like twenty after each other', async () => {
  const user = await t.make.user()
  const tries = await Promise.all(Array.from({ length: 20 }, (_, n) => wrong(logIn(openBrowser(t.db), user.email, `wrong-${n}`))))
  expect(tries.filter((answer) => answer !== 'TOO_MANY_REQUESTS')).toHaveLength(5)
})

test('wrong tries for one account are limited wherever they come from', async () => {
  await t.at('2026-01-05 09:00')
  const user = await t.make.user()
  const [home, stranger] = [openBrowser(t.db, '198.51.100.1'), openBrowser(t.db, '203.0.113.200')]
  await logIn(home, user.email)
  for (let n = 1; n < 100; n++) hit(`log-in-account|${user.email}`, 3600)
  expect(await wrong(logIn(stranger, user.email, 'wrong'))).toEqual(failed)
  expect(await wrong(logIn(stranger, user.email))).toBe('TOO_MANY_REQUESTS')

  // The attack does not lock the person out where they logged in before, and it ends after an hour.
  await logIn(home, user.email)
  await t.at('2026-01-05 10:01')
  await logIn(stranger, user.email)
  expect(await stranger.who()).toBe(user.id)
})

test('one address cannot try a password on every account, and right ones do not count', async () => {
  const [victim, regular] = [await t.make.user(), await t.make.user()]
  const browser = openBrowser(t.db, '198.51.100.1')
  await logIn(browser, regular.email)
  for (let n = 1; n < 300; n++) hit('log-in-address|198.51.100.1', 3600)
  expect(await wrong(logIn(browser, 'person@noodle.test'))).toEqual(failed)
  expect(await wrong(logIn(browser, victim.email))).toBe('TOO_MANY_REQUESTS')
  await logIn(browser, regular.email)
  expect(await browser.who()).toBe(regular.id)
})

test('an open page does not keep somebody logged in, but "keep me logged in" does', async () => {
  await t.at('2026-01-05 09:00')
  await settings.change(t.ctx, { session_timeout_minutes: 30 })
  const user = await t.make.user()
  const [browser, remembered] = [openBrowser(t.db), openBrowser(t.db)]
  await logIn(browser, user.email)
  await logIn(remembered, user.email, testPassword, true)
  await remembered.ask((api) => api.confirmPassword({ password: testPassword }))

  await t.at('2026-01-05 09:29')
  // Somebody is typing on this page.
  expect((await browser.visit({ 'x-noodle-active': '1' })).user?.id).toBe(user.id)
  await t.at('2026-01-05 09:58')
  expect(await browser.who()).toBe(user.id)
  await t.at('2026-01-05 10:00')
  expect(await browser.who()).toBeNull()
  // The log in page can say that the session ended.
  expect(browser.cookies.noodle_signed_in).toBe('1')

  await t.at('2026-01-08 10:00')
  const visit = await remembered.visit()
  expect(visit.user?.id).toBe(user.id)
  expect(visit.session?.data).toEqual({ remember: true })
})

test('an open session cannot be used to guess the password', async () => {
  await t.at('2026-01-05 09:00')
  const user = await t.make.user({ email: 'owner@noodle.test' })
  const api = t.as(user).accounts
  const change = (current_password: string) => wrong(api.changePassword({ current_password, ...twice }))
  for (let n = 1; n <= 5; n++) expect(await change(`wrong-${n}`)).toEqual({ current_password: 'The password is incorrect.' })
  expect(await change(testPassword)).toEqual({ current_password: 'Too many tries. Wait 15 minutes, then try again.' })
  // The same count on every page that asks for it.
  expect(await wrong(api.confirmPassword({ password: testPassword }))).toEqual({ password: 'Too many tries. Wait 15 minutes, then try again.' })

  await t.at('2026-01-05 09:16')
  expect(await wrong(api.confirmPassword({ password: '' }))).toEqual({ password: 'Fill in this field.' })
  expect(await change(testPassword)).toBe('ok')
})

test('a new password ends every other session and tells the person', async () => {
  const user = await t.make.user()
  const [here, there] = [openBrowser(t.db), openBrowser(t.db)]
  await logIn(here, user.email)
  await logIn(there, user.email)
  await here.ask((api) => api.changePassword({ current_password: testPassword, ...twice }))
  expect(await here.who()).toBe(user.id)
  expect(await there.who()).toBeNull()
  expect(await names()).toContain('user.password_changed')
  await t.jobs.all()
  expect((await t.mails()).map(({ to, subject }) => [to, subject])).toEqual([[user.email, 'Your password was changed']])
  expect(await wrong(logIn(there, user.email))).toEqual(failed)
  await logIn(there, user.email, newPassword)
})

test('a password is never cut off without saying so, and the rules of the site count once they are saved', async () => {
  const user = await t.make.user()
  await settings.change(t.ctx, { password_min_length: 12, password_check_breached: false })
  let current = testPassword
  const change = async (password: string) => {
    const answer = await wrong(t.as(user).accounts.changePassword({ current_password: current, password, password_confirmation: password }))
    if (answer === 'ok') current = password
    return answer
  }
  expect(await change('Short-77')).toEqual({ password: 'Use at least 12 characters.' })
  expect(await change('long-enough-77')).toHaveProperty('password')
  expect(await change(`Aa1!${'x'.repeat(69)}`)).toHaveProperty('password')
  expect(await change(`Aa1!${'ü'.repeat(35)}`)).toHaveProperty('password')
  expect(await change(`Aa1!${'x'.repeat(68)}`)).toBe('ok')
  expect(await wrong(t.as(user).accounts.changePassword({ current_password: current, password: 'Long-enough-77', password_confirmation: 'other' }))).toEqual({
    password: 'The two passwords are not the same.',
  })
})

test('a password from a data breach is refused, and the list never gets the password', async () => {
  const user = await t.make.user()
  await settings.change(t.ctx, { password_check_breached: true })
  const asked: string[] = []
  // SHA-1 of 'Password-12345'.
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return new Response(`${'0'.repeat(35)}:0\n5CB6FF3C6F5EBC1BD5D7E9F4C9B4D3A2F1E:3`)
  })
  try {
    expect(await wrong(t.as(user).accounts.changePassword({ current_password: testPassword, ...twice }))).toBe('ok')
    expect(asked[0]).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('people see where they are logged in and can end it, only their own', async () => {
  const [user, other] = [await t.make.user(), await t.make.user()]
  const [here, there, elsewhere] = [openBrowser(t.db), openBrowser(t.db, '203.0.113.9'), openBrowser(t.db)]
  await logIn(here, user.email)
  await logIn(there, user.email)
  await logIn(elsewhere, other.email)
  const list = await here.ask((api) => api.browsers())
  expect(list.map(({ label, ip, current }) => ({ label, ip, current })).toSorted((a) => (a.current ? -1 : 1))).toEqual([
    { label: 'Chrome, Windows', ip: '192.0.2.1', current: true },
    { label: 'Chrome, Windows', ip: '203.0.113.9', current: false },
  ])
  const idOf = async (browser: typeof here) => (await browser.visit()).session?.id ?? ''
  expect(await wrong(here.ask(async (api) => api.logOutBrowser({ id: await idOf(here) })))).toBe('CONFLICT')
  expect(await wrong(here.ask(async (api) => api.logOutBrowser({ id: await idOf(elsewhere) })))).toBe('NOT_FOUND')
  await here.ask(async (api) => api.logOutBrowser({ id: await idOf(there) }))
  expect(await there.who()).toBeNull()
  expect(await elsewhere.who()).toBe(other.id)
})

test('nextStep is what the session says, and logging in is possible during maintenance', async () => {
  const user = await t.make.user({ must_change_password: true })
  const browser = openBrowser(t.db)
  await settings.change(t.ctx, { maintenance_mode: true })
  await logIn(browser, user.email)
  const ctx = await browser.visit()
  expect(await nextStep(ctx as never)).toEqual({ url: '/account/password', proof: true })
})
