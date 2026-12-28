import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
const ids = {} as Record<Who, number>
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/groups.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  for (const { id, email } of await program.db.selectFrom('users').select(['id', 'email']).where('email', 'like', '%@noodle.test').execute()) {
    ids[email.split('@')[0] as Who] = id
  }
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 120_000 }
const button = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = ({ page }: Visit) => page.getByRole('dialog')
const inDialog = (visit: Visit, name: string) => dialog(visit).getByRole('button', { name, exact: true }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname + url.search))
const look = async (visit: Visit, name: string) => {
  if (shots) {
    // A dialog stands in the window, not somewhere on a long page.
    if ((await dialog(visit).count()) > 0) await visit.page.screenshot({ path: `${shots}/${name}.png` })
    else await visit.shot(`${shots}/${name}.png`)
  }
  expect(await visit.problems()).toEqual([])
}
/** Without the name of the column that a phone shows. The preview has the people in the order they were taken, the overview by name. */
const cells = async (table: Locator) => {
  const texts = await table.locator('td').allInnerTexts()
  return texts.map((text) =>
    text
      .replace(/^[^:]*: /, '')
      .trim()
      .split(', ')
      .sort()
      .join(', '),
  )
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

/** A course of its own with a teacher, an assistant and twelve students, so that nothing here changes what another test sees. */
async function classOf(name: string, given: object = {}) {
  const course = await make.course({ title: `Reef ecology ${name}`, code: `REEF ${name}`, starts_at: new Date(), ...given })
  const enrol = (user_id: number, role = 'student') => make.enrolment({ course_id: course.id, user_id, role })
  await enrol(ids.teacher, 'teacher')
  await enrol(ids.assistant, 'assistant')
  await enrol(ids.student1)
  const pupils = []
  for (let i = 0; i < 11; i++) {
    const pupil = await make.user({ name: `Pupil ${String.fromCharCode(65 + i)}` })
    await enrol(pupil.id)
    pupils.push(pupil)
  }
  return { course, at: `/courses/${course.id}`, pupils }
}

test.each(both)('groups are made, filled, changed and deleted: %s', long, async (name, window) => {
  const { course, at: address } = await classOf(`G ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`${address}/groups`)
  await says(visit, 'No groups yet')
  await look(visit, `empty-${name}`)

  await button(visit, 'Create group').click()
  await inDialog(visit, 'Save changes')
  await says(visit, 'Enter a name.')
  await dialog(visit).getByLabel('Group name').fill('Red reef')
  await dialog(visit).getByLabel('Group description').fill('We dive on **Monday**.')
  await dialog(visit).getByLabel('Enrolment key').fill('redreef1')
  await look(visit, `form-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Group saved.')
  await at(visit, /chosen=\d+/)
  await says(visit, 'Nobody is in this group yet.')

  await page.getByRole('link', { name: 'Add/remove users' }).click()
  await page.getByRole('heading', { name: 'Add or remove members: Red reef' }).waitFor()
  expect(await page.title()).toContain('Add or remove group members')
  const [members, potential] = ['Group members', 'Potential members'].map((label) => page.getByRole('region', { name: label, exact: true }))
  await potential!.getByLabel(/^Pupil A /).check()
  await potential!.getByRole('searchbox').fill('pupil b')
  await potential!.getByText('Potential members (1)').waitFor()
  await potential!.getByLabel(/^Pupil B /).check()
  // The one the search hides is still ticked, and the page says so.
  await potential!.getByText('2 selected').waitFor()
  await look(visit, `members-${name}`)
  await button(visit, 'Add').click()
  await says(visit, '2 people added.')
  await members!.getByText('Group members (2)').waitFor()
  await potential!.getByText('Everyone found is in this group.').waitFor()
  await members!.getByLabel(/^Pupil B /).check()
  await button(visit, 'Remove').click()
  await says(visit, '1 person removed.')
  await members!.getByText('Group members (1)').waitFor()

  await page.getByRole('link', { name: 'Back to groups' }).click()
  await page.getByRole('region', { name: 'Members of Red reef' }).getByText('Pupil A').waitFor()
  await button(visit, 'Edit group settings').click()
  expect(await dialog(visit).getByLabel('Group membership visibility').isDisabled()).toBe(true)
  await dialog(visit).getByRole('button', { name: 'Show the password' }).click()
  expect(await dialog(visit).getByLabel('Enrolment key').inputValue()).toBe('REDREEF1')
  await dialog(visit).getByLabel('Group name').fill('Crimson reef')
  await inDialog(visit, 'Save changes')
  await page.getByRole('heading', { name: 'Members of Crimson reef' }).waitFor()

  await button(visit, 'Import groups').click()
  await dialog(visit)
    .getByLabel('File')
    .setInputFiles({ name: 'groups.csv', mimeType: 'text/csv', buffer: Buffer.from('name,grouping\nBlue reef,Dive days\ncrimson reef,\nGreen reef,Dive days\n') })
  await dialog(visit).getByText('groups.csv').waitFor()
  await look(visit, `import-${name}`)
  await inDialog(visit, 'Import groups')
  await says(visit, 'Groups made: 2. Rows skipped: 1.')
  await button(visit, /^Green reef/).click()
  await page.getByRole('heading', { name: 'Members of Green reef' }).waitFor()
  await button(visit, /^Crimson reef/).click()
  await page.getByRole('region', { name: 'Members of Crimson reef' }).getByText('Pupil A').waitFor()
  await look(visit, `groups-${name}`)

  await button(visit, 'Delete selected group').click()
  await says(visit, 'Delete the group Crimson reef? The people stay in the course.')
  await agree(visit, 'Delete selected group')
  await says(visit, 'Group deleted. The people stay in the course.')
  await page.getByRole('heading', { name: 'Members of Blue reef' }).waitFor()
  expect(new URL(page.url()).search).toBe('')
  expect(await program.db.selectFrom('groups').select('name').where('course_id', '=', course.id).orderBy('name').execute()).toEqual([{ name: 'Blue reef' }, { name: 'Green reef' }])
  expect(await visit.problems()).toEqual([])
})

test.each(both)('groups come by themselves, and groupings hold them: %s', long, async (name, window) => {
  const { at: address } = await classOf(`A ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`${address}/groups/auto-create`)
  await button(visit, 'Preview').click()
  await says(visit, 'Enter a whole number from 1 to 500.')
  await page.getByLabel('Auto create based on').selectOption('Members per group')
  await page.getByRole('spinbutton', { name: 'Members per group' }).fill('5')
  await page.getByLabel('Prevent last small group').check()
  await page.getByLabel('Grouping of auto-created groups').selectOption('New grouping')
  await page.getByLabel('Grouping name').fill('Lab teams')
  await button(visit, 'Preview').click()
  const preview = page.getByRole('region', { name: 'Preview', exact: true })
  await preview.getByText('Groups (2)').first().waitFor()
  const shown = await cells(preview)
  await look(visit, `auto-${name}`)
  // What the preview showed is what is made, so it goes when the form says something else.
  await page.getByLabel('Naming scheme').fill('Lab #')
  await preview.first().waitFor({ state: 'detached' })
  await button(visit, 'Submit').click()
  await says(visit, '2 groups created.')
  await at(visit, /\/groups$/)

  await page.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Overview' }).click()
  const overview = page.getByRole('region', { name: 'Groups overview' })
  await overview.getByText('Lab 1').waitFor()
  const [, first, size, , second, rest] = await cells(overview)
  expect([first, size, second, rest]).toEqual(shown)
  await overview.getByRole('rowheader', { name: 'No group' }).waitFor()
  await look(visit, `overview-${name}`)
  await page.getByLabel('Group', { exact: true }).selectOption('Lab 2')
  await at(visit, /group=\d+/)
  await overview.getByText('Groups (1)').waitFor()
  expect(await overview.getByRole('rowheader', { name: 'No group' }).count()).toBe(0)

  await page.getByRole('navigation', { name: 'Groups' }).getByRole('link', { name: 'Groupings' }).click()
  await says(visit, 'Lab 1, Lab 2')
  await button(visit, 'Choose the groups in Lab teams').click()
  await dialog(visit).getByLabel('Lab 1').uncheck()
  await look(visit, `choose-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Groups saved.')
  await button(visit, 'Edit Lab teams').click()
  await dialog(visit).getByLabel('Grouping name').fill('Wet lab')
  await look(visit, `grouping-form-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Grouping saved.')
  await button(visit, 'Create grouping').click()
  await dialog(visit).getByLabel('Grouping name').fill('Dry lab')
  await inDialog(visit, 'Save changes')
  await says(visit, 'No groups')
  await look(visit, `groupings-${name}`)
  await button(visit, 'Delete Dry lab').click()
  await agree(visit, 'Delete')
  await says(visit, 'Grouping deleted. Its groups are kept.')
  await button(visit, 'Delete Wet lab').click()
  await agree(visit, 'Delete')
  await says(visit, 'No groupings yet')
  await look(visit, `groupings-empty-${name}`)
})

test.each(both)('an assistant looks and does not touch: %s', long, async (name, window) => {
  const { course, at: address, pupils } = await classOf(`S ${name}`, { group_mode: 'separate' })
  await make.groupOf(course, [{ id: ids.assistant }, ...pupils.slice(0, 3)], { name: 'Own reef' })
  await make.groupOf(course, pupils.slice(3, 5), { name: 'Far reef' })
  const visit = await program.open('assistant', window)
  const { page } = visit
  await visit.go(`${address}/groups`)
  await page.getByRole('heading', { name: 'Members of Own reef' }).waitFor()
  expect(await page.getByText('Far reef').count()).toBe(0)
  for (const label of ['Create group', 'Edit group settings', 'Delete selected group', 'Import groups']) expect(await button(visit, label).count()).toBe(0)
  await look(visit, `assistant-${name}`)
  await visit.go(`${address}/groups/overview`)
  await page.getByRole('rowheader', { name: 'Own reef' }).waitFor()
  expect(await page.getByText(/Far reef|No group$/).count()).toBe(0)
  expect(await visit.problems()).toEqual([])
})

test('the smallest phone', long, async () => {
  const { course, at: address, pupils } = await classOf('small')
  const group = await make.groupOf(course, pupils.slice(0, 2), { name: 'The people who dive on Monday at the northern reef' })
  await make.grouping({ course_id: course.id, name: 'Averyveryverylonggroupingnamewithoutanyspace' })
  const visit = await program.open('teacher', { width: 320, height: 640 })
  for (const page of ['groups', 'groups/auto-create', 'groups/overview', `groups/${group.id}/members`, 'groupings']) {
    await visit.go(`${address}/${page}`)
    await look(visit, `small-${page.replaceAll('/', '-').replace(String(group.id), 'one')}`)
  }
})
