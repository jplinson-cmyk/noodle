import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/content.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  const file = `${shots}/${name}.png`
  // A dialog stands in the window, not on the page.
  if (shots) await ((await visit.page.getByRole('dialog').count()) ? visit.page.screenshot({ path: file }) : visit.shot(file))
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]
const button = (page: Page, name: string | RegExp) => page.locator('#main').getByRole('button', { name, exact: typeof name === 'string' })
const choose = async (page: Page, menu: string, item: string) => {
  await page
    .locator('#main')
    .getByRole('button', { name: `Options for ${menu}`, exact: true })
    .click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
const edit = async (page: Page) => {
  await page.getByRole('switch', { name: 'Edit mode' }).click()
  await button(page, 'Bulk actions').waitFor()
}

test.each(both)('a student reads a course: %s', long, async (window, size) => {
  const visit = await program.open('student2', size)
  const { page } = visit
  await visit.go('/courses/1')
  await look(visit, `student-${window}`)

  // Closed stays closed, also the next time.
  await page.locator('#main').getByRole('button', { name: 'Start here', exact: true }).click()
  await page.getByRole('link', { name: 'How this course works' }).first().waitFor({ state: 'hidden' })
  await page.waitForLoadState('networkidle')
  await visit.go('/courses/1')
  expect(await page.locator('#main').getByRole('button', { name: 'Start here', exact: true }).getAttribute('aria-expanded')).toBe('false')
  await button(page, 'Collapse all').click()
  await look(visit, `closed-${window}`)
  await button(page, 'Expand all').click()

  if (window === 'phone')
    await page
      .getByRole('button', { name: /course index|contents/i })
      .first()
      .click()
  const index = page.getByRole('navigation', { name: 'Course index' })
  await index.getByRole('link', { name: 'Moon diary' }).waitFor()
  await look(visit, `index-${window}`)
  await index.getByRole('link', { name: 'Talk' }).click()
  await expect.poll(() => page.evaluate(() => Math.round((location.hash && document.querySelector(location.hash)?.getBoundingClientRect().top) || 999))).toBeLessThan(700)

  await page.locator('#main').getByRole('link', { name: 'Practise', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: 'Practise' }).waitFor()
  await look(visit, `alone-${window}`)
  await page.getByRole('link', { name: 'Next section: Talk' }).click()
  await page.getByRole('heading', { level: 1, name: 'Talk' }).waitFor()
})

test.each(both)('a teacher builds a section: %s', long, async (window, size) => {
  const visit = await program.open('teacher', size)
  const { page } = visit
  await visit.go('/courses/1')
  await edit(page)
  await look(visit, `edit-${window}`)

  await button(page, 'Add section').click()
  const made = page.getByRole('heading', { level: 2, name: /^Section \d/ })
  await made.waitFor()
  const old = (await made.textContent())?.trim()
  await button(page, `Rename ${old}`).click()
  await page.getByLabel(`New name for ${old}`).fill(`Tides, ${window}`)
  await page.keyboard.press('Enter')
  const section = page.getByRole('region', { name: `Tides, ${window}`, exact: true })

  // What can be added, by group, by word and with a star.
  await section.getByRole('button', { name: /^Activity or resource/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Add an activity or resource' })
  await dialog.getByRole('link', { name: 'Page', exact: true }).waitFor()
  await look(visit, `chooser-${window}`)
  await dialog.getByRole('button', { name: 'Star Quiz' }).click()
  await dialog.getByRole('button', { name: 'Starred' }).click()
  await expect.poll(() => dialog.locator('[data-tile]').allTextContents()).toEqual(['Quiz'])
  await dialog.getByRole('button', { name: 'Star Quiz' }).click()
  await dialog.getByText('No starred items yet.').waitFor()
  await dialog
    .getByRole('button', { name: 'About Quiz' })
    .or(dialog.getByRole('button', { name: 'All', exact: true }))
    .first()
    .click()
  await dialog.getByRole('button', { name: 'About Forum' }).click()
  await look(visit, `about-${window}`)
  await dialog.getByRole('button', { name: 'Back' }).click()
  await dialog.getByLabel('Search activities and resources').fill('subsec')
  await dialog.getByRole('link', { name: 'Subsection' }).click()
  await section.getByRole('heading', { level: 3, name: 'New subsection' }).waitFor()

  // The settings, with a restriction.
  await choose(page, `section Tides, ${window}`, 'Edit settings')
  const settings = page.getByRole('dialog', { name: 'Section settings' })
  await settings.getByLabel('Description').fill('About the **Moon**.')
  await settings.getByRole('button', { name: 'Restrict access' }).or(settings.getByText('Restrict access')).first().click()
  await settings.getByRole('button', { name: 'Add restriction...' }).click()
  await page.getByRole('dialog', { name: 'Add restriction...' }).getByRole('button', { name: 'Activity completion' }).click()
  await settings.getByRole('button', { name: 'Save changes' }).click()
  await settings.getByText('Choose an activity.').waitFor()
  await look(visit, `settings-${window}`)
  await settings.getByLabel('Activity', { exact: true }).selectOption({ label: 'Moon diary' })
  await settings.getByRole('button', { name: 'Save changes' }).click()
  await settings.waitFor({ state: 'hidden' })
  await section.getByText('Not available unless:').waitFor()
  await section.locator('strong', { hasText: 'Moon' }).waitFor()

  // Hidden, highlighted, moved with a list of places, deleted and brought back.
  await choose(page, `section Tides, ${window}`, 'Hide')
  await section.getByText('Hidden from students').waitFor()
  await choose(page, `section Tides, ${window}`, 'Move')
  await look(visit, `move-section-${window}`)
  await page.getByRole('dialog', { name: 'Move section' }).getByRole('button', { name: 'After Start here' }).click()
  await expect.poll(async () => (await page.locator('#main h2').allTextContents()).map((text) => text.trim()).indexOf(`Tides, ${window}`)).toBe(2)
  await choose(page, `section Tides, ${window}`, 'Delete')
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete' })
    .or(page.getByRole('dialog').getByRole('button', { name: 'Delete' }))
    .first()
    .click()
  await page.getByText('Move or delete the activities in this section first.', { exact: true }).waitFor()
  await visit.problems()
  await look(visit, `built-${window}`)
})

test.each(both)('a teacher writes an activity with a restriction, and only whoever meets it gets in: %s', long, async (window, size) => {
  const name = `Star map, ${window}`
  const teacher = await program.open('teacher', size)
  const { page } = teacher
  const { id } = await program.db.selectFrom('sections').select('id').where('course_id', '=', 1).where('title', '=', 'Talk').executeTakeFirstOrThrow()
  await teacher.go(`/courses/1/sections/${id}/activities/create/page`)
  await page.getByRole('heading', { level: 1, name: 'Add Page' }).waitFor()
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Page content', { exact: true }).fill('Look **north**.')
  for (const part of ['Dates', 'Common settings', 'Restrict access']) await page.locator('summary', { hasText: part }).click()
  await page.getByLabel('Section', { exact: true }).selectOption({ label: 'Start here' })
  await page.getByRole('radio', { name: /mark it as done/i }).check()

  const restrict = async (type: string) => {
    await page.getByRole('button', { name: 'Add restriction...' }).last().click()
    await page.getByRole('dialog', { name: 'Add restriction...' }).getByRole('button', { name: type, exact: true }).click()
  }
  await restrict('Activity completion')
  await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Observation sheet' })
  await restrict('Date')
  await page.getByLabel('Date and time').fill('2020-01-01T09:00')
  await page.getByLabel('All or any').waitFor()
  await restrict('Grade')
  await look(teacher, `form-${window}`)
  // What is wrong stands at its field, and nothing of what was typed is lost.
  await page.getByRole('button', { name: 'Save and return to course' }).click()
  await page.getByText('Choose a grade.', { exact: true }).waitFor()
  expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe(name)
  await page.getByRole('button', { name: 'Delete restriction 3: Grade' }).click()
  await page.getByRole('button', { name: 'Save and return to course' }).click()
  await page.waitForURL((url) => /^#activity-\d+$/.test(url.hash))
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  await row.getByText('Not available unless:').waitFor()
  await teacher.problems()

  // Ella has not opened the sheet: she reads why, and gets no link and no page.
  const activity = new URL(page.url()).hash.replace('#activity-', '/activities/')
  const ella = await program.open('student5', size)
  await ella.go('/courses/1')
  const hers = ella.page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  await hers.getByText(/Observation sheet is marked complete/).waitFor()
  expect(await hers.getByRole('link', { name }).count()).toBe(0)
  await look(ella, `restricted-${window}`)
  await ella.go(activity)
  await ella.page.getByText(/Not available unless/).waitFor()
  await ella.problems()
  await look(ella, `refused-${window}`)

  // Amara has, and she has finished the course.
  const amara = await program.open('student1', size)
  await amara.go('/courses/1')
  await amara.page.getByText('Course complete', { exact: true }).waitFor()
  await amara.page.locator('#main').getByRole('link', { name }).click()
  await amara.page.getByRole('heading', { level: 1, name }).waitFor()
  await amara.page.getByRole('button', { name: /^Mark as done/ }).click()
  await amara.page.getByRole('button', { name: /^Done/ }).waitFor()
  await look(amara, `activity-${window}`)
  const around = amara.page.getByRole('navigation', { name: 'Activities' })
  await around.getByRole('link', { name: /^Previous/ }).click()
  await amara.page.getByRole('heading', { level: 1, name: 'Observation records' }).waitFor()
  await around.getByRole('link', { name: /^Next/ }).click()
  await amara.page.getByRole('heading', { level: 1, name }).waitFor()

  // The menus of the course index work beside the activity itself. Who deletes what is open goes back to the course.
  await teacher.go(activity)
  if (!(await page.getByRole('switch', { name: 'Edit mode' }).isChecked())) await page.getByRole('switch', { name: 'Edit mode' }).click()
  const index = page.getByRole('navigation', { name: 'Course index' })
  const press = async (item: string) => {
    if (!(await index.isVisible()))
      await page
        .getByRole('button', { name: /course index/i })
        .first()
        .click()
    await index.getByRole('button', { name: `Options for ${name}`, exact: true }).click()
    if (item === 'Hide') await look(teacher, `index-menu-${window}`)
    await page.getByRole('menuitem', { name: item, exact: true }).click()
  }
  await press('Hide')
  await page.getByText('Hidden from students').first().waitFor({ state: 'attached' })
  await press('Delete')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await page.waitForURL((url) => url.pathname === '/courses/1')
})

/** The names of the activities in a card, from top to bottom. */
const names = (page: Page, section: string) =>
  page
    .getByRole('region', { name: section, exact: true })
    .locator('[id^=activity-]')
    .evaluateAll((rows) => rows.map((row) => row.querySelector('a')?.textContent))
const handle = (page: Page, name: string) => page.locator('#main').getByRole('button', { name: `${name}. Drag it, or press the up and down arrow keys.` })

test('a teacher moves things by hand, with the arrow keys and many at once', long, async () => {
  // High enough for the whole course, because dragging near an edge scrolls.
  const visit = await program.open('teacher', { height: 1500 })
  const { page } = visit
  await visit.go('/courses/2')
  await edit(page)
  await look(visit, 'second')
  const before = await names(page, 'Start here')
  const [first, second, third] = before as [string, string, string]

  // The focus stays on what was moved, so the next key moves it again.
  await handle(page, first).focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => names(page, 'Start here')).toEqual([second, first, third])
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => names(page, 'Start here')).toEqual([second, third, first])
  await expect.poll(() => handle(page, first).evaluate((button) => button === document.activeElement)).toBe(true)
  await page
    .getByRole('status')
    .filter({ hasText: `${first} moved down.` })
    .waitFor({ state: 'attached' })

  // Picked up with Space, the arrows are for the drag.
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Space')
  await expect.poll(() => names(page, 'Start here')).toEqual([second, first, third])

  // With the mouse, into another section.
  await page.waitForLoadState('networkidle')
  const start = await handle(page, first).boundingBox()
  const to = await page.getByRole('region', { name: 'Talk', exact: true }).locator('[id^=activity-]').first().boundingBox()
  if (!start || !to) throw new Error('Nothing to drag.')
  await page.mouse.move(start.x + 5, start.y + 5)
  await page.mouse.down()
  await page.mouse.move(start.x + 5, start.y + 30, { steps: 5 })
  await page.mouse.move(to.x + 30, to.y + 10, { steps: 20 })
  if (shots) await page.screenshot({ path: `${shots}/dragging.png` })
  await page.mouse.up()
  await expect.poll(() => names(page, 'Start here')).toEqual([second, third])
  expect(await names(page, 'Talk')).toContain(first)
  // The server has it too.
  await page.waitForLoadState('networkidle')
  await visit.go('/courses/2')
  await button(page, 'Bulk actions').waitFor()
  expect(await names(page, 'Start here')).toEqual([second, third])

  await button(page, 'Bulk actions').click()
  await page.getByLabel(`Select ${second}`, { exact: true }).check()
  await page.getByRole('button', { name: 'Select all in section Start here' }).click()
  const bar = page.getByRole('region', { name: 'Bulk actions' })
  await bar.getByText('2 selected').waitFor()
  await look(visit, 'bulk')
  await bar.getByRole('button', { name: 'Hide' }).click()
  await expect.poll(() => page.getByRole('region', { name: 'Start here', exact: true }).getByText('Hidden from students').count()).toBe(2)
  await bar.getByText('0 selected').waitFor()
  await page.getByLabel(`Select ${second}`, { exact: true }).check()
  await bar.getByRole('button', { name: 'Move' }).click()
  await look(visit, 'move')
  await page.getByRole('dialog', { name: 'Move activity' }).getByRole('button', { name: 'To the top of Talk' }).click()
  await expect.poll(async () => (await names(page, 'Talk'))[0]).toBe(second)
  await bar.getByRole('button', { name: 'Close bulk actions' }).click()
  await bar.waitFor({ state: 'detached' })
  await look(visit, 'moved')
})

test('an activity with work in it is kept, and one without comes back', long, async () => {
  const visit = await program.open('teacher', { width: 390, height: 800 })
  const { page } = visit
  await visit.go('/courses/1')
  await edit(page)
  const sure = async () => {
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await dialog.getByRole('button', { name: /^(Delete|OK|Yes)/ }).click()
  }
  await choose(page, 'Moon diary', 'Delete')
  await look(visit, 'sure')
  await sure()
  await page.getByText('Moon diary was not deleted', { exact: true }).waitFor()
  await page.waitForTimeout(500)
  await look(visit, 'kept')
  await button(page, 'Hide it').click()
  await page.getByText('Moon diary was not deleted', { exact: true }).waitFor({ state: 'detached' })
  await choose(page, 'Moon diary', 'Show')

  await choose(page, 'Star or planet?', 'Duplicate')
  await expect.poll(() => page.locator('#main').getByRole('link', { name: 'Star or planet?', exact: true }).count()).toBe(2)
  await page.locator('#main').getByRole('button', { name: 'Options for Star or planet?', exact: true }).last().click()
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await sure()
  await page.getByText(/^Deleted items/).click()
  await look(visit, 'deleted')
  await button(page, 'Restore Star or planet?').click()
  await expect.poll(() => page.locator('#main').getByRole('link', { name: 'Star or planet?', exact: true }).count()).toBe(2)
})

test('the other shapes of a course', long, async () => {
  const set = (values: { format: string; format_options: string | null }) => program.db.updateTable('courses').set(values).where('id', '=', 2).execute()
  const student = await program.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .select('users.email')
    .where('course_id', '=', 2)
    .where('role', '=', 'student')
    .executeTakeFirstOrThrow()
  const visit = await program.open(student.email.split('@')[0] as 'student1', { width: 390, height: 800 })
  const { page } = visit

  // Every section on a page of its own.
  await set({ format: 'topics', format_options: JSON.stringify({ layout: 'one' }) })
  await visit.go('/courses/2')
  await look(visit, 'one-section')
  await page.locator('#main').getByRole('link', { name: 'Practise', exact: true }).click()
  await page.getByRole('heading', { level: 1, name: 'Practise' }).waitFor()
  await page.getByLabel('Jump to a section').selectOption({ label: 'Talk' })
  await page.getByRole('heading', { level: 1, name: 'Talk' }).waitFor()
  await look(visit, 'one-section-alone')
  await visit.go('/courses/2?section=999999')
  await page.getByRole('heading', { level: 1, name: /not be found|not found/i }).waitFor()

  await set({ format: 'weekly', format_options: null })
  await visit.go('/courses/2')
  await look(visit, 'weekly')

  // One activity: the course leads to it.
  const { id } = await program.db
    .selectFrom('activities')
    .select('id')
    .where('course_id', '=', 2)
    .where('type', '=', 'page')
    .where('is_visible', '=', true)
    .executeTakeFirstOrThrow()
  await set({ format: 'single', format_options: JSON.stringify({ activity_id: id }) })
  await visit.go('/courses/2')
  await page.waitForURL((url) => url.pathname === `/activities/${id}`)
  await visit.problems()

  // Whoever is not in the course goes to the page to join it.
  await program.db.updateTable('courses').set({ self_enrolment: true }).where('id', '=', 2).execute()
  await program.db.deleteFrom('enrolments').where('course_id', '=', 2).where('role', '=', 'student').execute()
  await visit.go('/courses/2')
  await page.waitForURL((url) => url.pathname === '/courses/2/join')
})
