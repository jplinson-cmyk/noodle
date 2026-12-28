import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/site.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const button = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first()
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const saved = async ({ page }: Visit, message = 'Settings saved.') => {
  const toast = page.getByText(message).first()
  await toast.waitFor()
  await toast.waitFor({ state: 'hidden' })
}
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test.each(both)('every page of an administrator opens: %s', long, async (window, size) => {
  const admin = await program.open('admin', size)
  const { page } = admin
  await admin.go('/admin')
  await title(admin, 'Site administration')
  await page.getByRole('link', { name: 'Two-step sign-in for administrators' }).waitFor()
  await look(admin, `hub-${window}`)
  for (const tab of ['users', 'plugins', 'appearance', 'server', 'reports']) {
    await admin.go(`/admin?tab=${tab}`)
    await look(admin, `hub-${tab}-${window}`)
  }
  const pages = {
    'settings/site': 'Site settings',
    'settings/front-page': 'Front page settings',
    'settings/location': 'Location settings',
    'settings/security': 'Site security settings',
    'settings/sign-in': 'Sign-in and registration',
    'settings/features': 'Advanced features',
    'settings/course-defaults': 'Course default settings',
    'settings/backup-defaults': 'Automatic backups',
    'settings/grades': 'Grade settings',
    'settings/theme': 'Theme settings',
    'settings/logos': 'Logos',
    'settings/navigation': 'Navigation',
    'settings/email': 'Outgoing email settings',
    'settings/maintenance': 'Maintenance mode',
    'settings/cleanup': 'Clean-up',
    'settings/privacy': 'Privacy settings',
    'activity-types': 'Activity types',
    'setting-changes': 'Setting changes',
    'security-checks': 'Security checks',
    audit: 'Logs',
    mail: 'Test outgoing email',
    tasks: 'Scheduled tasks',
  }
  for (const [path, name] of Object.entries(pages)) {
    await admin.go(`/admin/${path}`)
    await title(admin, name)
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Site administration' }).waitFor()
    await look(admin, `${path.replace('/', '-')}-${window}`)
  }
})

test.each(both)('an administrator finds a setting and changes it in the results: %s', long, async (window, size) => {
  const admin = await program.open('admin', size)
  const { page } = admin
  await admin.go('/admin')
  await page.getByLabel('Search settings and pages').fill('name site')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Search results for: name site' }).waitFor()
  const form = page.getByRole('form', { name: 'Site settings' })
  await form.getByLabel('Full site name').fill('')
  await form.getByRole('button', { name: 'Save changes' }).click()
  await form.getByText('Fill in a name.').waitFor()
  await form.getByLabel('Full site name').fill(`School, ${window}`)
  await form.getByRole('button', { name: 'Save changes' }).click()
  await saved(admin)
  expect(await page.title()).toContain(`School, ${window}`)
  await look(admin, `search-${window}`)

  await page.getByLabel('Search settings and pages').fill('zebra')
  await button(admin, 'Search').click()
  await page.getByText('No results for zebra').waitFor()
  await look(admin, `search-nothing-${window}`)
  await page.goBack()
  await page.getByRole('heading', { name: 'Search results for: name site' }).waitFor()

  await admin.go('/admin/setting-changes')
  await page
    .getByRole('cell', { name: `School, ${window}` })
    .first()
    .waitFor()
  await look(admin, `changes-${window}`)
})

test('colour, pictures and the custom menu show at once', long, async () => {
  const admin = await program.open('admin')
  const { page } = admin
  await admin.go('/admin/settings/theme')
  const colour = page.getByRole('textbox', { name: 'Brand colour' })
  await colour.fill('#ffff00')
  await button(admin, 'Save changes').click()
  await page.getByText('This colour is too light to read. Choose a darker one.').waitFor()
  await page.getByLabel('Pick a colour').fill('#7a1fa2')
  expect(await colour.inputValue()).toBe('#7a1fa2')
  await button(admin, 'Save changes').click()
  await saved(admin)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-accent'))).toBe('#7a1fa2')
  await look(admin, 'theme-purple')

  await admin.go('/admin/settings/logos')
  const logo = page.getByRole('group', { name: 'Logo', exact: true })
  await logo.getByLabel('Choose a picture').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png })
  await logo.getByText('logo.png').waitFor()
  await button(admin, 'Save changes').click()
  await saved(admin)
  await logo.getByAltText('Logo as it is now').waitFor()
  await look(admin, 'logos-chosen')
  // A second save does not send the picture again.
  await button(admin, 'Save changes').click()
  await saved(admin)
  await logo.getByRole('button', { name: 'Remove Logo' }).click()
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }).click()
  await saved(admin, 'Picture removed.')
  await logo.getByLabel('Choose a picture').waitFor()

  await admin.go('/admin/settings/navigation')
  for (const [i, [text, address]] of [
    ['Library', 'javascript:alert(1)'],
    ['Handbook', '/courses'],
  ].entries()) {
    await button(admin, 'Add a link').click()
    await page
      .getByLabel('Text')
      .nth(i)
      .fill(text as string)
    await page
      .getByLabel('Address')
      .nth(i)
      .fill(address as string)
  }
  await button(admin, 'Save changes').click()
  await page.getByRole('listitem').getByText('Use a full web address').waitFor()
  await page.getByLabel('Address').first().fill('https://library.example')
  await button(admin, 'Move link 2 up').click()
  expect(await page.getByLabel('Text').first().inputValue()).toBe('Handbook')
  await button(admin, 'Save changes').click()
  await saved(admin)
  // The bar has no room for it beside everything an administrator has.
  await page.getByRole('navigation', { name: 'Site' }).getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Handbook' }).waitFor()
  await look(admin, 'navigation-links')
  await page.keyboard.press('Escape')
  await button(admin, 'Remove link 1').click()
  await button(admin, 'Remove link 1').click()
  await button(admin, 'Save changes').click()
  await saved(admin)
})

test.each(both)('switches, logs, mail and tasks work: %s', long, async (window, size) => {
  const admin = await program.open('admin', size)
  const { page } = admin
  await admin.go('/admin/activity-types')
  const wiki = page.getByRole('switch', { name: 'Teachers can add Wiki' })
  await wiki.click()
  await saved(admin, 'Wiki can no longer be added to courses.')
  expect(await wiki.isChecked()).toBe(false)
  await wiki.click()
  await saved(admin, 'Wiki can be added to courses again.')
  await look(admin, `switches-${window}`)

  await admin.go('/admin/audit')
  await page.getByRole('combobox', { name: 'Event' }).selectOption({ label: 'Settings changed' })
  await page.waitForURL(/event=settings\.changed/)
  await page.getByRole('searchbox', { name: 'Person' }).fill('admin')
  await page.waitForURL(/person=admin/)
  await look(admin, `logs-filtered-${window}`)
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download CSV' }).click()])
  expect(file.suggestedFilename()).toMatch(/^logs-\d{4}-\d\d-\d\d\.csv$/)
  await page.getByLabel('From').fill('2099-01-01')
  await page.getByText('No events match').waitFor()
  await look(admin, `logs-empty-${window}`)
  await button(admin, 'Clear filters').click()
  await page.waitForURL((url) => url.search === '')
  await expect.poll(() => page.getByRole('searchbox', { name: 'Person' }).inputValue()).toBe('')

  await admin.go('/admin/mail')
  await button(admin, /^Send a test email to/).click()
  await page.getByText('Nothing was sent.').waitFor()
  await look(admin, `mail-sent-${window}`)

  await admin.go('/admin/tasks')
  await button(admin, /^Run now/).click()
  await page
    .getByText(/The task runs in the background|waits or runs already/)
    .first()
    .waitFor()
  await look(admin, `tasks-started-${window}`)
})

test('maintenance keeps everybody out but administrators', long, async () => {
  const admin = await program.open('admin')
  const { page } = admin
  await admin.go('/admin/settings/maintenance')
  await page.getByRole('checkbox', { name: 'Maintenance mode' }).check()
  await page.getByLabel('Message', { exact: true }).fill('Back at **noon**.')
  await button(admin, 'Save changes').click()
  await page.getByText('Maintenance mode is on. Only administrators can use the site.').waitFor()
  await look(admin, 'maintenance-on')
  const student = await program.open('student1', { width: 390, height: 800 })
  await student.go('/admin')
  await title(student, 'Back soon')
  // As it was written, and with a way out for whoever has another account that gets in.
  await student.page.locator('strong', { hasText: 'noon' }).waitFor()
  await button(student, 'Log out').first().waitFor()
  const guest = await program.open(null)
  await guest.go('/')
  await guest.page.locator('strong', { hasText: 'noon' }).waitFor()
  await guest.page.getByRole('link', { name: 'Log in as an administrator' }).waitFor()
  await saved(admin)
  await page.getByRole('checkbox', { name: 'Maintenance mode' }).uncheck()
  await button(admin, 'Save changes').click()
  await saved(admin)
  await student.go('/login')
  await student.page.getByRole('heading', { level: 1 }).waitFor()
  expect(await student.page.getByText('Back soon').count()).toBe(0)
})

test('a manager finds only their own pages, and no settings', long, async () => {
  await program.db.updateTable('users').set({ site_role: 'manager' }).where('email', '=', 'student5@noodle.test').execute()
  const manager = await program.open('student5')
  const { page } = manager
  await manager.go('/admin')
  await title(manager, 'Site administration')
  expect(await page.getByText('Notices').count()).toBe(0)
  await manager.go('/admin?q=password')
  await page.getByText('No results for password').waitFor()
  await look(manager, 'hub-manager')
})

test('the tab stands in the address, whatever its letters, and an unknown one opens the first', long, async () => {
  const admin = await program.open('admin')
  const tabs = admin.page.getByRole('navigation', { name: 'Site administration' })
  for (const [address, name] of [
    ['?tab=REPORTS', 'Reports'],
    ['?tab=nonsense', 'General'],
  ]) {
    await admin.go(`/admin${address}`)
    expect(await tabs.locator('[aria-current=page]').innerText()).toBe(name)
    await admin.page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByText(name as string)
      .waitFor()
  }
})

test('others see nothing of it', long, async () => {
  const teacher = await program.open('teacher')
  await teacher.go('/admin')
  await teacher.page.getByRole('heading', { level: 1 }).waitFor()
  expect(await teacher.page.getByText('Site administration').count()).toBe(0)
  await look(teacher, 'hub-teacher', ['404: /api/site.hub'])
  await teacher.go('/admin/audit')
  await look(teacher, 'logs-teacher', ['403: /api/site.logs', '403: /api/site.eventNames'])
})
