import { beforeEach, expect, test, vi } from 'vitest'
import { hit } from '../../server/core/limits.ts'
import { settings } from '../../server/core/settings.ts'
import { nextStep } from '../../server/core/visit.ts'
import { sendInvitation, sendPasswordLink } from '../../server/modules/accounts/mails.ts'
import { type Kit, makeKit, testPassword } from '../kit/index.ts'
import { newPassword, openBrowser, twice, wrong } from './browser.ts'

// As on a site that sends email. The kit still writes the mails to its folder.
const post = vi.hoisted(() => ({ works: false }))
vi.mock('../../server/core/mail.ts', async (original) => {
  const real = await original<object>()
  return Object.defineProperty({ ...real }, 'mailWorks', { get: () => post.works, enumerable: true })
})

let t: Kit
beforeEach(async () => {
  post.works = false
  t = await makeKit()
  await t.at('2026-01-05 09:00')
})
const form = { name: 'John Doe', email: 'Test@Example.com', password: testPassword, password_confirmation: testPassword, custom: {} }
const person = (email: string) => t.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirstOrThrow()
type Browser = ReturnType<typeof openBrowser>
const logIn = (browser: Browser, email: string, password = testPassword) => browser.ask((api) => api.logIn({ email, password, remember: false }))

async function mailsAbout(subject: RegExp) {
  await t.jobs.all()
  return (await t.mails()).filter((mail) => subject.test(mail.subject))
}

/** The link in the last mail of this kind, as the page in the browser takes it apart. */
async function linkIn(subject: RegExp) {
  const mail = (await mailsAbout(subject)).at(-1)
  const url = new URL(/https?:\/\/\S+/.exec(mail?.text ?? '')?.[0] ?? '')
  const { expires = '', signature = '', email = '' } = Object.fromEntries(url.searchParams) as Record<string, string>
  return { to: mail?.to, parts: url.pathname.split('/').slice(1), expires, signature, email }
}
const verifyLink = async () => {
  const { parts, expires, signature } = await linkIn(/^Confirm/)
  return { id: Number(parts[2]), hash: parts[3] ?? '', expires, signature }
}
const resetToken = async () => (await linkIn(/^Choose a new password/)).parts[1] ?? ''
const invitation = async () => {
  const { parts, expires, signature } = await linkIn(/^Your account on /)
  return { user: Number(parts[1]), key: parts[2] ?? '', expires, signature }
}

test('closed registration does not exist', async () => {
  const browser = openBrowser(t.db)
  expect(await wrong(browser.ask((api) => api.signUpPage()))).toBe('NOT_FOUND')
  expect(await wrong(browser.ask((api) => api.signUp(form)))).toBe('NOT_FOUND')
  expect(await t.db.selectFrom('users').select('id').execute()).toEqual([])
})

test('somebody makes an account, and can go on once the address is confirmed', async () => {
  await settings.change(t.ctx, { registration_open: true, default_country: 'PH', default_city: 'Manila', default_email_notifications: false })
  const browser = openBrowser(t.db)
  // Nobody makes themselves an administrator.
  const more = { site_role: 'admin', email_verified_at: '2026-01-01' }
  await browser.ask((api) => api.signUp({ ...form, ...more }))
  const user = await person('test@example.com')
  expect(user).toMatchObject({ site_role: 'member', email_verified_at: null, country: 'PH', city: 'Manila', email_notifications: false, suspended_at: null })
  expect(await browser.who()).toBe(user.id)
  expect(await t.db.selectFrom('audit_events').select(['name', 'subject_id']).where('name', 'like', 'user.%').orderBy('id').execute()).toEqual([
    { name: 'user.created', subject_id: user.id },
    { name: 'user.login', subject_id: user.id },
  ])

  expect(await nextStep((await browser.visit()) as never)).toEqual({ url: '/email/verify', proof: false })
  expect(await wrong(browser.ask((api) => api.browsers()))).toBe('FORBIDDEN')
  const link = await verifyLink()
  expect(await wrong(browser.ask((api) => api.verifyEmail({ ...link, hash: 'x'.repeat(64) })))).toBe('FORBIDDEN')
  expect(await wrong(browser.ask((api) => api.verifyEmail({ ...link, expires: String(Number(link.expires) + 1) })))).toBe('FORBIDDEN')
  expect(await wrong(t.as(await t.make.user()).accounts.verifyEmail(link))).toBe('FORBIDDEN')
  await browser.ask((api) => api.verifyEmail(link))
  expect(await wrong(browser.ask((api) => api.browsers()))).toBe('ok')
})

test('a link to confirm an address stops working after an hour and when the address changes', async () => {
  const user = await t.make.user({ email_verified_at: null })
  const api = t.as(user).accounts
  await api.resendVerifyLink()
  const link = await verifyLink()
  const moveTo = (email: string) => t.db.updateTable('users').set({ email }).where('id', '=', user.id).execute()
  await moveTo('other@noodle.test')
  expect(await wrong(api.verifyEmail(link))).toBe('FORBIDDEN')
  await moveTo(user.email)
  await t.at('2026-01-05 10:01')
  expect(await wrong(api.verifyEmail(link))).toBe('FORBIDDEN')
})

test('an address can be used once whatever its case, and the domain and the password follow the rules', async () => {
  await settings.change(t.ctx, {
    registration_open: true,
    allowed_email_domains: '@school.test, example.com',
    denied_email_domains: 'bad.school.test',
    password_min_length: 12,
    password_check_breached: false,
  })
  await t.make.user({ email: 'ann@school.test' })
  const signUp = (email: string, password = 'Long-enough-77!') => wrong(openBrowser(t.db).ask((api) => api.signUp({ ...form, email, password, password_confirmation: password })))
  const domain = { email: 'Addresses at this email domain cannot be used on this site.' }
  expect(await signUp('ANN@school.test')).toEqual({ email: 'The email has already been taken.' })
  expect(await signUp('bob@other.test')).toEqual(domain)
  expect(await signUp('bob@bad.school.test')).toEqual(domain)
  expect(await signUp('bob@myschool.test')).toEqual(domain)
  expect(await signUp('bob@school.test', 'Short-77')).toHaveProperty('password')
  expect(await signUp('bob@mail.school.test')).toBe('ok')
  // Two clicks at the same moment.
  const both = await Promise.all([signUp('eve@school.test'), signUp('eve@school.test')])
  expect(both).toContainEqual({ email: 'The email has already been taken.' })
  expect(both).toContain('ok')
})

test('the form cannot be asked about a list of addresses', async () => {
  await settings.change(t.ctx, { registration_open: true })
  for (let n = 0; n < 300; n++) hit('sign-up-try|192.0.2.1', 3600)
  await expect(openBrowser(t.db).ask((api) => api.signUp(form))).rejects.toThrow('Too many new accounts were made from your network.')
})

test('registration asks extra questions, and what is left out is asked for later', async () => {
  await settings.change(t.ctx, { registration_open: true })
  await t.make.profileField({ shortname: 'house', name: 'House', type: 'menu', options: ['Red', 'Blue'], required: true, on_signup: true })
  await t.make.profileField({ shortname: 'secret', name: 'Staff note', visibility: 'hidden', on_signup: true, type: 'text' })
  await t.make.profileField({ shortname: 'later', name: 'Asked later', type: 'text' })
  const browser = openBrowser(t.db)
  expect((await browser.ask((api) => api.signUpPage())).fields.map((field) => field.shortname)).toEqual(['house'])

  expect(await wrong(browser.ask((api) => api.signUp({ ...form, custom: { house: 'Green' } })))).toEqual({ 'custom.house': 'Choose one from the list.' })
  await browser.ask((api) => api.signUp({ ...form, custom: { house: 'Red', secret: 'forged', later: 'forged' } }))
  expect(await t.db.selectFrom('profile_values').select('value').execute()).toEqual([{ value: 'Red' }])

  await openBrowser(t.db).ask((api) => api.signUp({ ...form, email: 'bob@example.com' }))
  const bob = await person('bob@example.com')
  await t.db.updateTable('users').set({ email_verified_at: new Date() }).where('id', '=', bob.id).execute()
  expect((await t.as(bob).accounts.details()).fields.map((field) => field.shortname)).toEqual(['house', 'later'])
  expect(await wrong(t.as(bob).accounts.browsers())).toBe('FORBIDDEN')
})

test('a forgotten password is chosen again through the link, once', async () => {
  const user = await t.make.user({ email_verified_at: null, must_change_password: true })
  const there = openBrowser(t.db)
  await logIn(there, user.email)
  const browser = openBrowser(t.db)
  await browser.ask((api) => api.forgotPassword({ email: user.email.toUpperCase() }))
  expect(await linkIn(/^Choose a new password/)).toMatchObject({ to: user.email, email: user.email, parts: ['reset-password', expect.any(String)] })
  const token = await resetToken()
  const reset = (more: object = {}) => wrong(browser.ask((api) => api.resetPassword({ token, email: user.email, ...twice, ...more })))

  const invalid = { email: 'This password reset link is invalid.' }
  expect(await reset({ token: 'wrong' })).toEqual(invalid)
  expect(await reset({ email: 'nobody@noodle.test' })).toEqual(invalid)
  // An administrator asked for a new one, so the old one does not count. The link stays good.
  expect(await reset({ password: testPassword, password_confirmation: testPassword })).toEqual({ password: 'Choose a password you have not used here before.' })
  expect(await reset()).toBe('ok')
  expect(await reset()).toEqual(invalid)

  expect(await person(user.email)).toMatchObject({ must_change_password: false, email_verified_at: new Date() })
  expect(await there.who()).toBeNull()
  await logIn(browser, user.email, newPassword)
  expect(await mailsAbout(/^Your password was changed$/)).toHaveLength(1)
})

test('a used link keeps the day an address was confirmed, and it is too old after an hour', async () => {
  const user = await t.make.user({ email_verified_at: new Date('2025-01-02T03:04:05Z') })
  const browser = openBrowser(t.db)
  await browser.ask((api) => api.forgotPassword({ email: user.email }))
  const token = await resetToken()
  const reset = () => wrong(browser.ask((api) => api.resetPassword({ token, email: user.email, ...twice })))
  await t.at('2026-01-05 10:01')
  expect(await reset()).toEqual({ email: 'This password reset link is invalid.' })
  await t.at('2026-01-05 09:59')
  expect(await reset()).toBe('ok')
  expect((await person(user.email)).email_verified_at).toEqual(new Date('2025-01-02T03:04:05Z'))
})

test('the form for a forgotten password does not show who has an account, and it is limited', async () => {
  const user = await t.make.user()
  const browser = openBrowser(t.db)
  const ask = (email: string) => wrong(browser.ask((api) => api.forgotPassword({ email })))
  expect([await ask(user.email), await ask(user.email), await ask('nobody@noodle.test')]).toEqual(['ok', 'ok', 'ok'])
  // The second one came too soon.
  expect(await mailsAbout(/^Choose/)).toHaveLength(1)
  for (const minute of [2, 4, 6]) {
    await t.at(`2026-01-05 09:0${minute}`)
    await ask(user.email)
  }
  expect(await ask(user.email.toUpperCase())).toBe('TOO_MANY_REQUESTS')
  expect(await mailsAbout(/^Choose/)).toHaveLength(4)
  for (let n = 6; n < 60; n++) hit('forgot-address|192.0.2.1', 3600)
  expect(await ask('one.more@noodle.test')).toBe('TOO_MANY_REQUESTS')
  expect(await wrong(openBrowser(t.db, '203.0.113.9').ask((api) => api.forgotPassword({ email: user.email })))).toBe('ok')
})

test('a new password through a link ends the count of wrong ones', async () => {
  const user = await t.make.user()
  const browser = openBrowser(t.db)
  for (let n = 0; n < 5; n++) hit(`log-in|${user.email}|192.0.2.1`, 900)
  for (let n = 0; n < 100; n++) hit(`log-in-account|${user.email}`, 3600)
  expect(await wrong(logIn(browser, user.email))).toBe('TOO_MANY_REQUESTS')
  await browser.ask((api) => api.forgotPassword({ email: user.email }))
  const token = await resetToken()
  await browser.ask((api) => api.resetPassword({ token, email: user.email, ...twice }))
  await logIn(browser, user.email, newPassword)
  expect(await browser.who()).toBe(user.id)
})

test('the old password alone cannot choose the new one that an administrator asked for', async () => {
  post.works = true
  const user = await t.make.user({ created_at: new Date('2025-01-01'), must_change_password: true })
  const browser = openBrowser(t.db)
  await logIn(browser, user.email)
  expect(await browser.ask((api) => api.choosePasswordPage())).toMatchObject({ asked: true, byLink: true })
  expect(await wrong(browser.ask((api) => api.choosePassword({ current_password: testPassword, ...twice })))).toBe('FORBIDDEN')

  // A stranger with the old password would set up their own two steps, or take the copy of the data.
  for (const page of ['twoStep', 'requests', 'details', 'profile', 'pendingPolicies', 'passkeys', 'browsers'] as const) {
    expect([page, await wrong(browser.ask<unknown>((api) => api[page]()))]).toEqual([page, 'FORBIDDEN'])
  }
  expect(await wrong(browser.ask((api) => api.changePassword({ current_password: testPassword, ...twice })))).toBe('FORBIDDEN')

  await browser.ask((api) => api.sendMyPasswordLink())
  expect(await browser.who()).toBeNull()
  const token = await resetToken()
  await browser.ask((api) => api.resetPassword({ token, email: user.email, ...twice }))
  expect((await person(user.email)).must_change_password).toBe(false)
})

test('a first password from an administrator works without an email, but not twice', async () => {
  post.works = true
  // Nobody but the administrator ever confirmed this address.
  const user = await t.make.user({ must_change_password: true })
  const api = t.as(user).accounts
  const same = { current_password: testPassword, password: testPassword, password_confirmation: testPassword }
  expect(await wrong(api.choosePassword(same))).toEqual({ password: 'Choose a password you have not used here before.' })
  await api.choosePassword({ current_password: testPassword, ...twice })
  expect((await person(user.email)).must_change_password).toBe(false)
  expect(await wrong(api.choosePassword({ current_password: newPassword, ...twice }))).toBe('FORBIDDEN')
})

test('an address that was not confirmed comes before the new password, and cannot be changed then', async () => {
  const user = await t.make.user({ email_verified_at: null, must_change_password: true })
  const browser = openBrowser(t.db)
  await logIn(browser, user.email)
  expect(await nextStep((await browser.visit()) as never)).toEqual({ url: '/email/verify', proof: true })
  expect(await wrong(browser.ask((api) => api.profile()))).toBe('FORBIDDEN')
  expect(await wrong(browser.ask((api) => api.choosePassword({ current_password: testPassword, ...twice })))).toBe('FORBIDDEN')
  await browser.ask((api) => api.resendVerifyLink())
  expect(await mailsAbout(/^Confirm/)).toHaveLength(1)
})

test('an invitation works once, and a newer one ends it', async () => {
  const user = await t.make.user({ name: 'Ina Invited', email_verified_at: null })
  await sendInvitation(t.ctx, user.id)
  const first = await invitation()
  await sendPasswordLink(t.ctx, { id: user.id, email_verified_at: null })
  await t.jobs.all()
  const all = await Promise.all((await mailsAbout(/^Your account on /)).map((mail) => /invitations\/\d+\/(\w+)/.exec(mail.text)?.[1]))
  expect(new Set(all).size).toBe(2)
  const newer = (await mailsAbout(/^Your account on /)).find((mail) => !mail.text.includes(first.key))
  const url = new URL(/https?:\/\/\S+/.exec(newer?.text ?? '')?.[0] ?? '')
  const second = { user: user.id, key: url.pathname.split('/')[3] ?? '', expires: url.searchParams.get('expires') ?? '', signature: url.searchParams.get('signature') ?? '' }

  const browser = openBrowser(t.db)
  expect(await browser.ask((api) => api.invitation(first))).toBeNull()
  expect(await browser.ask((api) => api.invitation({ ...second, signature: 'x' }))).toBeNull()
  expect(await browser.ask((api) => api.invitation(second))).toMatchObject({ name: 'Ina Invited', email: user.email })
  // It has a password that nobody knows.
  expect(await wrong(logIn(browser, user.email))).toHaveProperty('email')
  const both = await Promise.all([1, 2].map(() => wrong(openBrowser(t.db).ask((api) => api.acceptInvitation({ ...second, ...twice })))))
  expect(both.toSorted()).toEqual(['FORBIDDEN', 'ok'])
  expect(await browser.ask((api) => api.invitation(second))).toBeNull()
  await logIn(browser, user.email, newPassword)
  expect(await browser.who()).toBe(user.id)
  // Nobody hears that "their password was changed" when they only join.
  expect(await mailsAbout(/changed/)).toEqual([])
})

test('an invitation stops working after a week or when the person is suspended', async () => {
  const user = await t.make.user({ email_verified_at: null })
  await sendInvitation(t.ctx, user.id)
  const link = await invitation()
  const works = async () => (await openBrowser(t.db).ask((api) => api.invitation(link))) !== null
  const suspend = (suspended_at: Date | null) => t.db.updateTable('users').set({ suspended_at }).where('id', '=', user.id).execute()
  expect(await works()).toBe(true)
  await suspend(new Date())
  expect(await works()).toBe(false)
  await suspend(null)
  await t.at('2026-01-12 09:01')
  expect(await works()).toBe(false)
})
