import { hash } from 'bcryptjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { systemContext } from '../../server/core/context.ts'
import { settings } from '../../server/core/settings.ts'
import { codeAt } from '../../server/core/twofactor.ts'
import { invitationUrl, newResetLink, verifyUrl } from '../../server/modules/accounts/links.ts'
import { type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

const password = 'Correct-horse-9'
const long = { timeout: 60_000 }
const set = (values: Parameters<typeof settings.change>[1]) => settings.change(systemContext(program.db), values)
const personOf = (email: string) => program.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirstOrThrow()
/** The links in emails carry the address of the site; the tests know another one. */
const pathOf = (url: string) => new URL(url).pathname + new URL(url).search
const at = async ({ page }: Visit, path: string | RegExp) =>
  page.waitForURL((url) => (typeof path === 'string' ? url.pathname + url.search === path : path.test(url.pathname + url.search)))
const press = ({ page }: Visit, name: string) => page.getByRole('button', { name, exact: true }).click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const title = ({ page }: Visit, name: string | RegExp) => page.getByRole('heading', { level: 1, name }).waitFor()

async function withPassword(who: Who) {
  const email = `${who}@noodle.test`
  await program.db
    .updateTable('users')
    .set({ password: await hash(password, 4) })
    .where('email', '=', email)
    .execute()
  return email
}

async function logIn(visit: Visit, email: string, address = '/login') {
  await visit.go(address)
  await type(visit, 'Email address', email)
  await type(visit, 'Password', password)
  await press(visit, 'Log in')
}

test('somebody new makes an account, confirms the address, agrees and is in', long, async () => {
  await set({ registration_open: true, registration_notice: 'Use your **school** address.' })
  const policy = await program.db
    .insertInto('policies')
    .values({ title: 'House rules', type: 'site', summary: 'Be kind.', body: 'Really.', optional: false, audience: 'everyone', status: 'active', version: 1 })
    .returning('id')
    .executeTakeFirstOrThrow()
  try {
    const visit = await program.open(null, { width: 390 })
    await visit.go('/login')
    await visit.page.getByRole('link', { name: 'Create an account' }).click()
    await title(visit, 'Create an account')
    await says(visit, 'school')
    expect(await visit.page.getByRole('link', { name: /House rules/ }).getAttribute('href')).toBe(`/policies/${policy.id}`)
    await type(visit, 'Full name', 'Nia Newcomer')
    await type(visit, 'Email address', 'student1@noodle.test')
    await type(visit, 'Password', password)
    await type(visit, 'Confirm password', 'something else')
    await press(visit, 'Create account')
    await visit.page.locator('[aria-invalid=true]').first().waitFor()
    await type(visit, 'Confirm password', password)
    await type(visit, 'Email address', 'newcomer@noodle.test')
    await press(visit, 'Create account')

    await at(visit, '/email/verify')
    await says(visit, 'We sent a link to newcomer@noodle.test')
    await visit.go('/account/data')
    await at(visit, '/account/data')
    await visit.go('/user/preferences')
    await at(visit, '/email/verify')

    await visit.go(`${pathOf(verifyUrl(await personOf('newcomer@noodle.test')))}0`)
    await visit.page.getByRole('alert').waitFor()
    await visit.go(pathOf(verifyUrl(await personOf('newcomer@noodle.test'))))
    await at(visit, /^\/(?!email)/)
    await visit.go('/user/preferences')
    await at(visit, '/policies/agree')
    await press(visit, 'Continue')
    await visit.page.locator('.text-error').first().waitFor()
    await visit.page.getByLabel('I have read this and I agree: House rules').check()
    await press(visit, 'Continue')
    await at(visit, /^\/(?!policies)/)
    expect((await program.db.selectFrom('policy_agreements').selectAll().where('policy_id', '=', policy.id).execute()).length).toBe(1)
  } finally {
    await program.db.deleteFrom('policy_agreements').where('policy_id', '=', policy.id).execute()
    await program.db.deleteFrom('policies').where('id', '=', policy.id).execute()
    await set({ registration_open: false })
  }
})

test('logging in: one message for both fields, back to the page they came for, and out again', long, async () => {
  const email = await withPassword('student1')
  const visit = await program.open()
  await visit.go('/user/preferences')
  await at(visit, '/login?next=%2Fuser%2Fpreferences')
  await type(visit, 'Email address', email)
  await type(visit, 'Password', 'wrong')
  await press(visit, 'Log in')
  await visit.page.getByRole('alert').waitFor()
  expect(await visit.page.locator('[aria-invalid=true]').count()).toBe(0)
  await type(visit, 'Password', password)
  await press(visit, 'Log in')
  await title(visit, 'Preferences')

  await program.db
    .deleteFrom('sessions')
    .where('user_id', '=', (await personOf(email)).id)
    .execute()
  await visit.page.getByRole('link', { name: 'Calendar preferences' }).click()
  await at(visit, '/login?next=%2Fuser%2Fpreferences%2Fcalendar')
  await says(visit, 'Your session has ended. Log in again to carry on.')

  await logIn(visit, email, '/login?next=//evil.test')
  await at(visit, '/dashboard')
  await press(visit, 'User menu for Amara Osei')
  await visit.page.getByRole('menuitem', { name: 'Log out' }).click()
  await visit.page.getByRole('link', { name: 'Log in' }).first().waitFor()
})

test('a forgotten password is chosen again with a link', long, async () => {
  const visit = await program.open()
  await visit.go('/forgot-password')
  await type(visit, 'Email address', 'student2@noodle.test')
  await press(visit, 'Send the link')
  await says(visit, 'If this address has an account')
  expect(await visit.problems()).toEqual([])

  await visit.go(pathOf(await newResetLink(systemContext(program.db), 'student2@noodle.test')))
  await type(visit, 'New password', password)
  await type(visit, 'Confirm new password', password)
  await press(visit, 'Save new password')
  await at(visit, '/login?done=reset')
  await says(visit, 'Your password has been reset.')
  await logIn(visit, 'student2@noodle.test')
  await at(visit, '/dashboard')
})

test('an invitation works once', long, async () => {
  await program.db.updateTable('users').set({ email_verified_at: null }).where('email', '=', 'student5@noodle.test').execute()
  const link = pathOf(invitationUrl(await personOf('student5@noodle.test')))
  const visit = await program.open()
  await visit.go(link)
  await title(visit, /^Welcome, /)
  await type(visit, 'Password', password)
  await type(visit, 'Password again', password)
  await press(visit, 'Set password')
  await at(visit, '/login?done=invited')
  await visit.go(link)
  await title(visit, 'This invitation no longer works')
  expect(await visit.problems()).toEqual([])
})

test('two-step sign-in: set up, codes, a phone that is lost, and off again', long, async () => {
  const email = await withPassword('student3')
  const visit = await program.open('student3', { width: 390 })
  await visit.go('/account/two-step')
  await press(visit, 'Set up two-step sign-in')
  const secret = await visit.page.locator('.font-mono').textContent()
  // The picture really is one, also under the Content-Security-Policy.
  await expect.poll(() => visit.page.getByAltText('QR code').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await type(visit, 'Type the 6 digits the app shows', '000000')
  await press(visit, 'Turn on')
  await visit.page.locator('[aria-invalid=true]').waitFor()
  await type(visit, 'Type the 6 digits the app shows', codeAt(secret ?? ''))
  await press(visit, 'Turn on')
  await says(visit, 'Recovery codes')
  await visit.page
    .getByRole('listitem')
    .getByText(/^\w+-\w+$/)
    .first()
    .waitFor()
  const codes = await visit.page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').allTextContents()
  expect(codes.length).toBeGreaterThan(4)

  const other = await program.open()
  await logIn(other, email, '/login?next=/user/sessions')
  await at(other, '/two-factor-challenge?next=/user/sessions')
  await type(other, 'Code from your authenticator app', codeAt(secret ?? '', Date.now() + 30_000))
  await press(other, 'Continue')
  await at(other, '/user/sessions')

  const lost = await program.open()
  await logIn(lost, email)
  await press(lost, 'I do not have my phone')
  await type(lost, 'Recovery code', codes[0] ?? '')
  await press(lost, 'Continue')
  await at(lost, '/dashboard')

  await press(visit, 'Turn off two-step sign-in')
  await visit.page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click()
  await says(visit, 'Two-step sign-in is off.')
})

test('security settings ask for the password, and a passkey logs in without one', long, async () => {
  const email = await withPassword('student4')
  const visit = await program.open()
  const device = await visit.page.context().newCDPSession(visit.page)
  await device.send('WebAuthn.enable')
  await device.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
  })
  await logIn(visit, email, '/login?next=/settings/security')
  await at(visit, '/settings/security')
  // As if the log in was long ago.
  const { id } = await personOf(email)
  const { payload } = await program.db.selectFrom('sessions').select('payload').where('user_id', '=', id).executeTakeFirstOrThrow()
  await program.db
    .updateTable('sessions')
    .set({ payload: payload.replace(/"confirmed_at":\d+/, '"confirmed_at":1') })
    .where('user_id', '=', id)
    .execute()
  await visit.go('/settings/security')
  await visit.page.getByRole('heading', { name: 'Confirm your password' }).waitFor()
  await type(visit, 'Password', password)
  await press(visit, 'Continue')

  await type(visit, 'Name', 'My phone')
  await press(visit, 'Add a passkey')
  await says(visit, 'Passkey added.')
  await press(visit, 'Add a passkey')
  await visit.page.locator('[aria-invalid=true]').first().waitFor()
  expect(await visit.problems()).toEqual([])

  await visit.page.context().clearCookies()
  await visit.go('/login?next=/settings/security')
  await press(visit, 'Log in with a passkey')
  await at(visit, '/settings/security')
  // Nobody typed a password for this one.
  await type(visit, 'Password', password)
  await press(visit, 'Continue')
  await press(visit, 'Remove My phone')
  await visit.page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await says(visit, 'Passkey removed.')

  await type(visit, 'Current password', password)
  await type(visit, 'New password', `${password}!`)
  await type(visit, 'Confirm new password', `${password}!`)
  await press(visit, 'Save new password')
  await says(visit, 'Password changed.')
})

test('a profile is saved with a picture, and a mistake opens its section', long, async () => {
  const visit = await program.open('student2')
  await visit.go('/settings/profile')
  await press(visit, 'Expand all')
  await type(visit, 'Web page', 'javascript:alert(1)')
  await press(visit, 'Collapse all')
  await press(visit, 'Update profile')
  const field = visit.page.getByLabel('Web page')
  await expect.poll(() => field.evaluate((input) => input === document.activeElement)).toBe(true)
  await field.fill('https://example.com')
  const picture = await visit.page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 })
    canvas.getContext('2d')?.fillRect(0, 0, 1200, 800)
    return canvas.toDataURL('image/png').split(',')[1] ?? ''
  })
  await visit.page
    .getByRole('button', { name: 'User picture' })
    .or(visit.page.locator('summary', { hasText: 'User picture' }))
    .click()
  await visit.page.getByLabel('New picture').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') })
  await visit.page.getByText('me.jpg').waitFor()
  await press(visit, 'Update profile')
  await says(visit, 'Saved.')
  const shown = visit.page.locator('main img').first()
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([512, 512])
  expect(await visit.problems()).toEqual([])
})

test('a request for a copy, and another browser that is logged out', long, async () => {
  const visit = await program.open('student1')
  await visit.go('/account/data')
  await press(visit, 'Send request')
  await says(visit, 'Request sent.')
  await visit.page.getByRole('row', { name: /^Copy of data/ }).waitFor()

  await program.open('student1')
  await visit.go('/user/sessions')
  const others = visit.page.getByRole('button', { name: /^Log out: / })
  const count = await others.count()
  expect(count).toBeGreaterThan(0)
  await others.first().click()
  await expect.poll(() => others.count()).toBe(count - 1)
})

test('maintenance keeps everybody out but administrators, in the words of the administrator', long, async () => {
  await set({ maintenance_mode: true, maintenance_message: 'Back at noon.' })
  try {
    const visit = await program.open('student1')
    await visit.go('/user/preferences/calendar')
    await says(visit, 'Back at noon.')
    const admin = await program.open('admin')
    await admin.go('/user/preferences/calendar')
    await title(admin, 'Calendar preferences')
  } finally {
    await set({ maintenance_mode: false })
  }
})

test.each([
  [320, false],
  [390, true],
  [1280, false],
])('every page fits a window of %i px and has nothing wrong', long, async (width, dark) => {
  await set({ registration_open: true })
  const guest = await program.open(null, { width, dark })
  for (const path of ['/login', '/register', '/forgot-password', '/reset-password/x?email=a@b.test', '/policies', '/nowhere']) {
    await guest.go(path)
    expect([path, await guest.problems()]).toEqual([path, []])
  }
  const student = await program.open('student3', { width, dark })
  const pages = ['/settings/profile', '/settings/security', '/settings/appearance', '/user/preferences', '/user/preferences/calendar', '/user/sessions']
  for (const path of [...pages, '/account/two-step', '/account/details', '/account/data', '/policies/agree']) {
    await student.go(path)
    expect([path, await student.problems()]).toEqual([path, []])
  }
})
