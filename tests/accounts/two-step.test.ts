import { beforeEach, expect, test } from 'vitest'
import { decrypt, encrypt } from '../../server/core/secret.ts'
import { settings } from '../../server/core/settings.ts'
import { codeAt } from '../../server/core/twofactor.ts'
import { nextStep } from '../../server/core/visit.ts'
import { resetTwoStep } from '../../server/modules/accounts/two-step.ts'
import { type Kit, makeKit, type Row, testPassword } from '../kit/index.ts'
import { openBrowser, twice, wrong } from './browser.ts'

let t: Kit
let owner: Row<'users'>
beforeEach(async () => {
  t = await makeKit()
  await t.at('2026-01-05 09:00')
  owner = await t.make.administrator()
})

type Browser = ReturnType<typeof openBrowser>
const notRight = 'This code is not right. Wait for the next one and type that. If it keeps failing, set the clock of your phone to automatic.'
const logIn = (browser: Browser) => browser.ask((api) => api.logIn({ email: owner.email, password: testPassword, remember: false }))
const stored = () => t.db.selectFrom('users').select('two_factor_secret').where('id', '=', owner.id).executeTakeFirstOrThrow()
const secret = async () => decrypt((await stored()).two_factor_secret ?? '')
const step = async (browser: Browser) => (await nextStep((await browser.visit()) as never))?.url ?? null
const typed = (code = '', recovery_code = '') => ({ code, recovery_code })

async function setUp(browser: Browser) {
  if ((await browser.who()) === null) await logIn(browser)
  await browser.ask((api) => api.confirmPassword({ password: testPassword }))
  await browser.ask((api) => api.startTwoStep())
  const key = await secret()
  return { key, ...(await browser.ask((api) => api.confirmTwoStep({ code: codeAt(key) }))) }
}

test('setting it up asks for the password first, and for a right code', async () => {
  const browser = openBrowser(t.db)
  await logIn(browser)
  expect(await browser.ask((api) => api.twoStep())).toEqual({ confirmed: false, on: false, required: false, setup: null })
  expect(await wrong(browser.ask((api) => api.startTwoStep()))).toBe('FORBIDDEN')

  await browser.ask((api) => api.confirmPassword({ password: testPassword }))
  await browser.ask((api) => api.startTwoStep())
  const page = await browser.ask((api) => api.twoStep())
  expect(page.setup?.secret).toBe(await secret())
  expect(page.setup?.qr).toContain('<svg')
  expect(await wrong(browser.ask((api) => api.confirmTwoStep({ code: '000000' })))).toEqual({ code: notRight })
  expect((await browser.ask((api) => api.twoStep())).on).toBe(false)

  const { codes } = await browser.ask(async (api) => api.confirmTwoStep({ code: codeAt(await secret()) }))
  expect(codes).toHaveLength(8)
  expect(await browser.ask((api) => api.twoStep())).toMatchObject({ on: true, setup: null })
  expect(await wrong(browser.ask((api) => api.startTwoStep()))).toBe('FORBIDDEN')

  await browser.ask((api) => api.turnOffTwoStep())
  await t.jobs.all()
  expect((await t.mails()).map((mail) => mail.subject).toSorted()).toEqual(['Two-step sign-in was turned off', 'Two-step sign-in was turned on'])
  expect((await stored()).two_factor_secret).toBeNull()
})

test('only the browser that started the set up sees the key', async () => {
  const [thief, mine] = [openBrowser(t.db), openBrowser(t.db)]
  for (const browser of [thief, mine]) {
    await logIn(browser)
    await browser.ask((api) => api.confirmPassword({ password: testPassword }))
  }
  await thief.ask((api) => api.startTwoStep())
  const theirs = await secret()
  expect((await mine.ask((api) => api.twoStep())).setup).toBeNull()
  await mine.ask((api) => api.startTwoStep())
  expect(await secret()).not.toBe(theirs)
  expect((await thief.ask((api) => api.twoStep())).setup).toBeNull()
  expect((await mine.ask((api) => api.twoStep())).setup?.secret).toBe(await secret())
})

test('turning it on ends every log in without a code', async () => {
  const [thief, mine] = [openBrowser(t.db), openBrowser(t.db)]
  await thief.ask((api) => api.logIn({ email: owner.email, password: testPassword, remember: true }))
  await setUp(mine)
  expect(await mine.who()).toBe(owner.id)
  expect(await thief.who()).toBeNull()
})

test('logging in asks for the code or a recovery code, and each works once', async () => {
  const { key, codes } = await setUp(openBrowser(t.db))
  const browser = openBrowser(t.db)
  expect(await wrong(browser.ask((api) => api.logInWithCode(typed('000000'))))).toBe('UNAUTHORIZED')
  expect(await logIn(browser)).toEqual({ next: 'code' })
  expect(await browser.who()).toBeNull()
  expect((await browser.ask((api) => api.logInPage())).waitsForCode).toBe(true)
  expect(await wrong(browser.ask((api) => api.logInWithCode(typed('000 000'))))).toEqual({ code: notRight })
  // The set up used this one.
  expect(await wrong(browser.ask((api) => api.logInWithCode(typed(codeAt(key)))))).toEqual({ code: notRight })
  const next = codeAt(key, Date.now() + 30_000)
  await browser.ask((api) => api.logInWithCode(typed(`${next.slice(0, 3)} ${next.slice(3)}`)))
  expect(await browser.who()).toBe(owner.id)

  await browser.ask((api) => api.logOut())
  await logIn(browser)
  await browser.ask((api) => api.logInWithCode(typed('', codes[0])))
  expect(await browser.who()).toBe(owner.id)
  await browser.ask((api) => api.logOut())
  await logIn(browser)
  expect(await wrong(browser.ask((api) => api.logInWithCode(typed('', codes[0]))))).toEqual({
    recovery_code: 'This recovery code is not right, or it was used before. Try another one.',
  })
  const failures = await t.db.selectFrom('audit_events').select('user_id').where('name', '=', 'user.two_step_failed').execute()
  expect(failures).toEqual(Array(3).fill({ user_id: null }))
})

test('one recovery code does not let two people in at the same moment', async () => {
  const { codes } = await setUp(openBrowser(t.db))
  const both = [openBrowser(t.db, '203.0.113.1'), openBrowser(t.db, '203.0.113.2')]
  for (const browser of both) await logIn(browser)
  await Promise.all(both.map((browser) => wrong(browser.ask((api) => api.logInWithCode(typed('', codes[0]))))))
  const inside = await Promise.all(both.map((browser) => browser.who()))
  expect(inside.filter(Boolean)).toHaveLength(1)
})

test('codes cannot be guessed, also not by starting the log in again elsewhere', async () => {
  const { codes } = await setUp(openBrowser(t.db))
  for (let n = 1; n <= 5; n++) {
    const browser = openBrowser(t.db, `203.0.113.${n}`)
    await logIn(browser)
    expect(await wrong(browser.ask((api) => api.logInWithCode(typed('000000'))))).toEqual({ code: notRight })
  }
  const browser = openBrowser(t.db)
  await logIn(browser)
  expect(await wrong(browser.ask((api) => api.logInWithCode(typed('', codes[0]))))).toBe('TOO_MANY_REQUESTS')
  await t.at('2026-01-05 09:16')
  await logIn(browser)
  await browser.ask((api) => api.logInWithCode(typed('', codes[0])))
  expect(await browser.who()).toBe(owner.id)
})

test('a log in that waits for its code ends when the way to log in changes', async () => {
  const first = openBrowser(t.db)
  const { codes } = await setUp(first)

  const waiting = openBrowser(t.db)
  await logIn(waiting)
  await first.ask((api) => api.changePassword({ current_password: testPassword, ...twice }))
  expect(await wrong(waiting.ask((api) => api.logInWithCode(typed('', codes[0]))))).toBe('UNAUTHORIZED')
  expect((await waiting.ask((api) => api.logInPage())).waitsForCode).toBe(false)

  await waiting.ask((api) => api.logIn({ email: owner.email, password: twice.password, remember: false }))
  await resetTwoStep(t.ctx, owner.id)
  expect(await wrong(waiting.ask((api) => api.logInWithCode(typed('', codes[1]))))).toBe('UNAUTHORIZED')
  expect(await waiting.who()).toBeNull()
})

test('an administrator can ask staff for two steps, and nothing else opens before', async () => {
  const student = await t.make.student(await t.make.course())
  const teacher = await t.make.teacher(await t.make.course())
  await settings.change(t.ctx, { two_factor_policy: 'staff' })
  const browser = openBrowser(t.db)
  await logIn(browser)
  expect(await step(browser)).toBe('/account/two-step')
  expect(await wrong(browser.ask((api) => api.requests()))).toBe('FORBIDDEN')
  expect(await wrong(browser.ask((api) => api.profile()))).toBe('FORBIDDEN')
  expect(await wrong(t.as(student).accounts.requests())).toBe('ok')
  expect(await wrong(t.as(teacher).accounts.requests())).toBe('FORBIDDEN')
  await settings.change(t.ctx, { two_factor_policy: 'everyone' })
  expect(await wrong(t.as(student).accounts.requests())).toBe('FORBIDDEN')

  await setUp(browser)
  expect(await step(browser)).toBeNull()
  // To use another phone. Until that one is set up, the site stays closed.
  await browser.ask((api) => api.turnOffTwoStep())
  expect(await step(browser)).toBe('/account/two-step')
})

test('recovery codes that are made or shown leave a trace', async () => {
  await t.db
    .updateTable('users')
    .set({ two_factor_secret: encrypt('JBSWY3DPEHPK3PXP'), two_factor_recovery_codes: encrypt('["recovery-one"]'), two_factor_confirmed_at: new Date() })
    .where('id', '=', owner.id)
    .execute()
  const api = t.as(owner).accounts
  expect(await api.showRecoveryCodes()).toEqual({ codes: ['recovery-one'] })
  expect((await api.makeRecoveryCodes()).codes).not.toContain('recovery-one')
  const events = await t.db.selectFrom('audit_events').select('name').where('user_id', '=', owner.id).orderBy('id').execute()
  expect(events.map((event) => event.name)).toEqual(['user.two_step_codes_shown', 'user.two_step_codes_made'])
  await t.jobs.all()
  expect(await t.mails()).toHaveLength(1)
})
