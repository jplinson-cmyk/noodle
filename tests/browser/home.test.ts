import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/home.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const pick = ({ page }: Visit, name: string | RegExp) => page.getByRole('menuitem', { name, exact: typeof name === 'string' }).click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
/** The answer to "Delete this?" */
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name }).waitFor()
const block = ({ page }: Visit, name: string) => page.getByRole('region', { name, exact: true })
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look, Who][] = [
  ['phone', { width: 390, height: 800, dark: true }, 'student3'],
  ['wide', {}, 'student2'],
]

test.each(both)('the dashboard can be arranged: %s', long, async (window, size, who) => {
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/dashboard')
  await title(visit, 'Dashboard')
  await block(visit, 'Course overview').getByRole('heading', { name: 'Writing for Study' }).waitFor()
  await look(visit, `dashboard-${window}`)

  // By course, and the choice is still there next time.
  await press(visit, /^Sort the timeline/)
  await page.getByRole('menuitemradio', { name: 'Sort by courses' }).click()
  await block(visit, 'Timeline').getByRole('heading', { name: 'Writing for Study' }).waitFor()
  await look(visit, `timeline-by-course-${window}`)
  await page.getByLabel('Search by activity type or name').fill('nothing like this')
  await block(visit, 'Timeline').getByText('No upcoming activities due').first().waitFor()

  await page.getByRole('switch', { name: 'Edit mode' }).click()
  await press(visit, 'Add a block')
  await look(visit, `add-block-${window}`)
  await press(visit, 'Text')
  await page.getByText('Empty. Choose Configure to write something here.').waitFor()
  await press(visit, 'Actions for the Text block')
  await pick(visit, 'Configure')
  await type(visit, 'Title', 'My notes')
  await type(visit, 'Content', '**Swim** <script>alert(1)</script>')
  await press(visit, 'Save')
  await page.locator('strong', { hasText: 'Swim' }).waitFor()

  const order = () =>
    page
      .locator('main')
      .getByRole('button', { name: /^Actions for the/ })
      .evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))
  const before = await order()
  await press(visit, 'Actions for the My notes block')
  await pick(visit, 'Move up')
  await expect.poll(order).toEqual([before[0], before[1], before[3], before[2]])
  await look(visit, `editing-${window}`)
  await press(visit, 'Actions for the Recently accessed items block')
  await pick(visit, 'Delete')
  await page.getByText('Delete the Recently accessed items block from your dashboard?').waitFor()
  await agree(visit, 'Delete')
  await expect.poll(async () => (await order()).length).toBe(3)

  await visit.go('/dashboard')
  await expect.poll(order).toEqual([before[0], before[3], before[2]])
  await block(visit, 'My notes').waitFor()
  await press(visit, 'Reset page to default')
  await agree(visit, 'Reset')
  await expect.poll(order).toEqual(before.slice(0, 3))
  await look(visit, `reset-${window}`)
})

test('a page that was opened is in the recent items, and a block can be dragged with the keyboard, also to the side', long, async () => {
  const visit = await program.open('student4', {})
  const { id } = await program.db.selectFrom('activities').select('id').where('title', '=', 'Moon diary').executeTakeFirstOrThrow()
  const noted = visit.page.waitForResponse((answer) => answer.url().includes('people.visit'))
  await visit.go(`/activities/${id}`)
  await noted
  await visit.go('/dashboard')
  await block(visit, 'Recently accessed items').getByRole('link', { name: 'Moon diary' }).waitFor()
  await visit.page.getByRole('switch', { name: 'Edit mode' }).click()
  const places = async () => (await visit.page.getByRole('button', { name: /^Actions for the/ }).evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).join()
  await visit.page.getByRole('button', { name: 'Move Timeline' }).focus()
  const before = await places()
  for (const key of ['Space', 'ArrowDown', 'Space']) {
    await visit.page.keyboard.press(key)
    // Each step is drawn before the next one counts.
    await visit.page.waitForTimeout(300)
  }
  await expect.poll(places).not.toBe(before)
  await press(visit, 'Actions for the Timeline block')
  await pick(visit, 'Move to the side')
  await expect.poll(async () => (await places()).split(',').at(-1)).toContain('Timeline')
  await look(visit, 'timeline-at-the-side')
})

test('the user menu leads to the personal pages', long, async () => {
  const visit = await program.open('student4', { width: 390, height: 800, dark: true })
  await visit.go('/dashboard')
  await press(visit, /^User menu for/)
  const links = await visit.page.getByRole('menuitem').evaluateAll((all) => all.map((one) => one.getAttribute('href')))
  expect(links).toEqual(expect.arrayContaining(['/user', '/grades', '/calendar', '/user/files', '/user/reports', '/user/preferences']))
  await look(visit, 'user-menu-phone')
})

test.each(both)('courses can be starred and removed from view: %s', long, async (window, size, who) => {
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/my/courses')
  await title(visit, 'My courses')
  const star = async () => {
    await press(visit, 'Actions for Writing for Study')
    await pick(visit, 'Star this course')
  }
  await star()
  await page.getByText('Starred', { exact: true }).waitFor({ state: 'attached' })
  await look(visit, `my-courses-${window}`)
  await press(visit, 'Actions for Writing for Study')
  await pick(visit, 'Remove from view')
  await page.getByRole('heading', { name: 'Writing for Study' }).waitFor({ state: 'detached' })
  await press(visit, /^Show these courses/)
  await page.getByRole('menuitemradio', { name: 'Removed from view', exact: true }).click()
  await page.getByRole('heading', { name: 'Writing for Study' }).waitFor()
  await press(visit, 'Actions for Writing for Study')
  await pick(visit, 'Restore to view')
  await page.getByText('No courses').waitFor()
  await press(visit, /^Show these courses/)
  await page.getByRole('menuitemradio', { name: /^All/ }).click()
  if (window === 'wide') {
    await press(visit, /^Layout/)
    await page.getByRole('menuitemradio', { name: 'Summary' }).click()
    await page.getByText('Plan, draft and improve').waitFor()
    await look(visit, 'my-courses-summary')
  }
})

test.each(both)('events are added, changed and deleted in the calendar: %s', long, async (window, size) => {
  const visit = await program.open('teacher', size)
  const { page } = visit
  await visit.go('/calendar')
  await title(visit, 'Calendar')
  await look(visit, `calendar-month-${window}`)

  await page.getByRole('link', { name: 'Day', exact: true }).click()
  await page.getByText('There are no events on this day').or(page.getByRole('article').first()).first().waitFor()
  await press(visit, 'New event')
  await press(visit, 'Save')
  await page.getByText('Fill in this field.').waitFor()
  await type(visit, 'Event title', `Excursion, ${window}`)
  await page.getByLabel('Type of event').selectOption('Course')
  await page.getByRole('dialog').getByLabel('Course', { exact: true }).selectOption('Writing for Study')
  await press(visit, 'Show more')
  await type(visit, 'Location', 'Bondi Beach')
  await page.getByRole('radio', { name: 'Duration in minutes' }).check()
  await type(visit, 'Minutes', '90')
  await page.getByLabel('Repeat this event').check()
  await look(visit, `event-form-${window}`)
  await press(visit, 'Save')
  const card = page.getByRole('article').filter({ hasText: `Excursion, ${window}` })
  await card.getByText('Bondi Beach').waitFor()
  await look(visit, `calendar-day-${window}`)

  await press(visit, `Edit Excursion, ${window}`)
  await page.getByText('Course: Writing for Study').waitFor()
  await type(visit, 'Location', 'Coogee Beach')
  await page.getByLabel('Also change the other events in this series').check()
  await press(visit, 'Save')
  await card.getByText('Coogee Beach').waitFor()

  await page.getByRole('link', { name: 'Upcoming events', exact: true }).click()
  await card.first().waitFor()
  await look(visit, `calendar-upcoming-${window}`)
  // Site and course events off, and still off next time.
  await press(visit, 'Course events')
  await card.first().waitFor({ state: 'detached' })
  await visit.go('/calendar?view=upcoming')
  expect(await page.getByRole('button', { name: 'Course events' }).getAttribute('aria-pressed')).toBe('false')
  await press(visit, 'Course events')
  await card.first().waitFor()

  await press(visit, `Delete Excursion, ${window}`)
  await page.getByText(`Delete "Excursion, ${window}"? This cannot be undone.`).waitFor()
  await page.getByLabel('Also delete the other events in this series').check()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await card.first().waitFor({ state: 'detached' })
  await look(visit, `calendar-after-${window}`)
})

test.each(both)('calendars go out and come in: %s', long, async (window, size, who) => {
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/calendar')
  await page.getByRole('link', { name: 'Import or export calendars' }).click()
  await title(visit, 'Export calendar')
  await press(visit, 'Get calendar URL')
  const address = page.getByLabel('Calendar URL')
  await address.waitFor()
  const first = await address.inputValue()
  expect(await (await fetch(first)).text()).toContain('BEGIN:VCALENDAR')
  await page.getByRole('radio', { name: 'Custom range' }).check()
  await look(visit, `calendar-export-${window}`)
  await press(visit, 'Replace this address')
  await agree(visit, 'Replace this address')
  await expect.poll(() => address.inputValue()).not.toBe(first)
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Export', exact: true }).click()
  expect((await file).suggestedFilename()).toBe('calendar.ics')

  await page.getByRole('link', { name: 'Imported calendars' }).click()
  await page.getByText('No imported calendars yet.').waitFor()
  await type(visit, 'Calendar name', 'Rowing')
  await page.getByRole('textbox', { name: 'Calendar URL' }).fill('http://127.0.0.1/x.ics')
  await press(visit, 'Import calendar')
  await page.getByText('This address could not be reached.').waitFor()
  await look(visit, `calendar-import-${window}`, ['400: /api/home.importCalendar'])
  await page.getByRole('radio', { name: 'Calendar file (.ics)' }).check()
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  await page.locator('input[type=file]').setInputFiles({
    name: 'rowing.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Regatta\nDTSTART:${day}T120000Z\nEND:VEVENT\nEND:VCALENDAR`),
  })
  await page.getByText('rowing.ics').waitFor()
  await press(visit, 'Import calendar')
  await page.getByRole('row', { name: /Rowing/ }).waitFor()
  await look(visit, `calendar-imported-${window}`)
  await press(visit, 'Remove: Rowing')
  await page.getByText('Remove this calendar and all its events?').waitFor()
  await agree(visit, 'Remove')
  await page.getByText('No imported calendars yet.').waitFor()
})

test.each(both)('private files: %s', long, async (window, size, who) => {
  const visit = await program.open(who, size)
  const { page } = visit
  await visit.go('/user/files')
  await title(visit, 'Private files')
  await page.getByText('Nothing here yet.').waitFor()
  await press(visit, 'Create folder')
  await type(visit, 'Name', 'Term 1')
  await press(visit, 'Create')
  await press(visit, 'Folder Term 1')
  const add = (...names: string[]) => page.locator('input[type=file]').setInputFiles(names.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('notes') })))
  await add('essay.txt', 'virus.exe', 'A very long name of a file with everything about the tides of the sea.txt')
  await page.getByRole('link', { name: /^essay.txt/ }).waitFor()
  await page
    .getByRole('alert')
    .getByText(/virus.exe/)
    .waitFor()
  await look(visit, `files-icons-${window}`)

  await press(visit, 'Display as a table')
  await page.getByRole('columnheader', { name: 'Last changed' }).waitFor()
  await look(visit, `files-table-${window}`)
  await press(visit, 'Actions for essay.txt')
  await pick(visit, 'Rename')
  await type(visit, 'Name', 'draft')
  await press(visit, 'Rename')
  await press(visit, 'Actions for draft.txt')
  await pick(visit, 'Move')
  await page.getByLabel('To folder').selectOption('Files')
  await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click()
  await page.getByRole('link', { name: /^draft.txt/ }).waitFor({ state: 'detached' })
  await press(visit, 'Display as a tree')
  await page.getByRole('link', { name: /^draft.txt/ }).waitFor()
  await look(visit, `files-tree-${window}`)

  const zip = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download all' }).click()
  expect((await zip).suggestedFilename()).toBe('private-files.zip')
  await press(visit, 'Actions for Term 1')
  await pick(visit, 'Delete')
  await page.getByText('Delete "Term 1" and everything in it? This cannot be undone.').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await page.getByText('Term 1').first().waitFor({ state: 'detached' })
  await visit.go('/dashboard')
})

const pages = ['/', '/dashboard', '/my/courses', '/calendar', '/calendar?view=day', '/calendar?view=upcoming', '/calendar/export', '/calendar/imported', '/user/files']

test.each(['student1', 'assistant', 'teacher', 'admin'] as const)('every page opens, also in a small window: %s', long, async (who) => {
  const visit = await program.open(who, { width: 320 })
  for (const path of pages) {
    await visit.go(path)
    await look(visit, `small-${who}${path.replaceAll(/\W/g, '-')}`)
  }
})

test.each(both)('a visitor sees the front page, and is asked to log in for the others: %s', long, async (window, size) => {
  const visit = await program.open(null, size)
  await visit.go('/')
  await visit.page.getByRole('heading', { name: 'Available courses' }).waitFor()
  await look(visit, `front-${window}`)
  await visit.go('/dashboard')
  await visit.page.waitForURL(/\/login/)
  await look(visit, `log-in-${window}`)

  await program.db
    .insertInto('settings')
    .values({ key: 'front_items_guest', value: '["search","categories","courses"]' })
    .onConflict((row) => row.column('key').doNothing())
    .execute()
  await visit.go('/')
  await type(visit, 'Search courses', 'writing')
  await look(visit, `front-search-${window}`)
  await visit.page.locator('main').getByRole('button', { name: 'Search' }).click()
  // The list of courses asks a visitor to log in first, and comes after that.
  await visit.page.waitForURL((url) => url.searchParams.get('next') === '/courses?search=writing')
  await program.db.deleteFrom('settings').where('key', '=', 'front_items_guest').execute()

  const teacher = await program.open('teacher', size)
  await teacher.go('/')
  await teacher.page.getByRole('link', { name: 'Go to dashboard' }).click()
  await title(teacher, 'Dashboard')
  await block(teacher, 'Timeline')
    .getByRole('link', { name: /^Grade/ })
    .first()
    .waitFor()
  await look(teacher, `dashboard-teacher-${window}`)
})
