import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let course: number
/** "Our sightings" of the example data: entries need approval and can have comments. */
let sightings: number
beforeAll(async () => {
  program = await startProgram()
  const activity = await program.db.selectFrom('activities').select(['id', 'course_id']).where('type', '=', 'database').executeTakeFirstOrThrow()
  sightings = activity.id
  course = activity.course_id
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/records.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const follow = ({ page }: Visit, name: string) => page.getByRole('link', { name, exact: true }).first().click()
const choose = ({ page }: Visit, name: string) => page.getByRole('menuitem', { name, exact: true }).click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const heading = ({ page }: Visit, name: string, level = 2) => page.getByRole('heading', { level, name, exact: true }).waitFor()
/** The answer in the dialog that asks whether one is sure. */
const sure = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const look = async (visit: Visit, name: string, refused: unknown[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a teacher sets a database up: %s', long, async (window, size) => {
  const name = `Birds of the bay, ${window}`
  const teacher = await program.open('teacher', size)
  const { id: section } = await program.db.selectFrom('sections').select('id').where('course_id', '=', course).orderBy('position').executeTakeFirstOrThrow()
  await teacher.go(`/courses/${course}/sections/${section}/activities/create/database`)
  await heading(teacher, 'Add Database', 1)
  await type(teacher, 'Name', name)
  await says(teacher, 'After saving you choose the fields of the entry form.')
  await teacher.page.getByLabel('Require approval').check()
  await teacher.page.getByLabel('Allow changes to approved entries').waitFor()
  await teacher.page.getByLabel('Require approval').uncheck()
  await look(teacher, `settings-${window}`)
  await press(teacher, 'Save and display')

  await says(teacher, 'This database has no fields yet')
  await look(teacher, `no-fields-${window}`)
  await follow(teacher, 'Use a preset')
  await heading(teacher, 'Presets')
  await look(teacher, `presets-${window}`)
  await press(teacher, 'Use this preset: Useful sources')
  await says(teacher, 'Preset used. 4 fields added.')
  await heading(teacher, 'Fields')

  await press(teacher, 'Create a field')
  await choose(teacher, 'Checkboxes')
  await type(teacher, 'Field name', 'Good for')
  await press(teacher, 'Save')
  await says(teacher, 'Write at least one choice.')
  await look(teacher, `new-field-${window}`)
  await type(teacher, 'Choices, one on each line', 'Reading\nWatching\n')
  await press(teacher, 'Save')
  await says(teacher, 'Field saved.')
  await press(teacher, 'Move Good for up')
  await expect.poll(() => teacher.page.getByRole('row').nth(4).innerText()).toContain('Good for')
  await press(teacher, 'Edit Good for')
  await expect.poll(() => teacher.page.getByLabel('Choices, one on each line').inputValue()).toBe('Reading\nWatching')
  await press(teacher, 'Cancel')
  await teacher.page.getByLabel('Default sort field').selectOption('Name')
  await press(teacher, 'Save')
  await says(teacher, 'Sorting saved.')
  await look(teacher, `fields-${window}`)
  await press(teacher, 'Delete Address')
  await says(teacher, 'Delete the field Address? Its answers disappear from every entry.')
  await sure(teacher, 'Delete')
  await says(teacher, 'Field deleted.')
  await teacher.page.getByRole('row').nth(5).waitFor({ state: 'detached' })
  await look(teacher, `field-gone-${window}`)
})

test.each(both)('a student adds an entry, and a teacher approves it: %s', long, async (window, size) => {
  const what = `A shooting star, ${window}`
  // A day is the same day west of Greenwich, too.
  await program.db.updateTable('users').set({ timezone: 'America/New_York' }).where('email', '=', 'student2@noodle.test').execute()
  const student = await program.open('student2', size)
  await student.go(`/activities/${sightings}`)
  await heading(student, 'Our sightings', 1)
  // What waits for approval is for its writer and for staff.
  await says(student, '2 entries.')
  await look(student, `list-student-${window}`)
  await follow(student, 'Add entry')
  await heading(student, 'Add entry')
  await type(student, 'What I saw', what)
  await press(student, 'Save')
  await student.page.locator('.text-error').first().waitFor()
  await look(student, `form-${window}`)
  await type(student, 'Date', '2026-02-04')
  await student.page.getByRole('radio', { name: 'Telescope' }).check()
  await type(student, 'Notes', 'It was **fast**.')
  await press(student, 'Save')
  await says(student, 'Entry saved. Others see it once a teacher approves it.')
  await heading(student, 'Single view')
  await says(student, '4 Feb 2026')
  await student.page.locator('strong', { hasText: 'fast' }).waitFor()
  await look(student, `entry-waiting-${window}`)

  const teacher = await program.open('teacher', size)
  await teacher.go(`/activities/${sightings}`)
  await says(teacher, '4 entries.')
  await look(teacher, `list-teacher-${window}`)
  await type(teacher, 'Search', 'shooting')
  await says(teacher, 'One entry.')
  await teacher.page.getByText('Advanced search').click()
  await teacher.page.getByLabel('Seen with').selectOption('Eyes only')
  await says(teacher, 'No entry matches your search')
  await look(teacher, `list-nothing-${window}`)
  await teacher.page.getByLabel('Seen with').selectOption('Telescope')
  await says(teacher, 'One entry.')
  // The address keeps all of it.
  await teacher.page.reload()
  await says(teacher, 'One entry.')
  expect(await teacher.page.getByLabel('Seen with').inputValue()).toBe('Telescope')
  await teacher.page.getByLabel('Select the entry of Ben Carter').check()
  await says(teacher, 'One entry selected')
  await look(teacher, `list-chosen-${window}`)
  await press(teacher, 'Approve')
  await says(teacher, 'Entries approved.')
  await teacher.page.getByText('Waiting for approval').waitFor({ state: 'detached' })
  await press(teacher, 'Clear search')
  await says(teacher, '4 entries.')

  await press(teacher, 'Actions for the entry of Ben Carter')
  await choose(teacher, 'Show more')
  await type(teacher, 'Add a comment', 'Lovely. **Where** was that?')
  await press(teacher, 'Save comment')
  await says(teacher, 'Comment added.')
  await teacher.page.locator('strong', { hasText: 'Where' }).waitFor()
  await heading(teacher, 'Comments (1)')
  expect(await teacher.page.getByLabel('Add a comment').inputValue()).toBe('')
  await look(teacher, `entry-comment-${window}`)
  await press(teacher, /^Delete the comment of/)
  await sure(teacher, 'Delete')
  await says(teacher, 'Comment deleted.')
  await heading(teacher, 'Comments (0)')

  await press(teacher, 'Actions for the entry of Ben Carter')
  await choose(teacher, 'Delete')
  await says(teacher, 'Delete this entry?')
  await sure(teacher, 'Delete')
  await says(teacher, '3 entries.')
  // The page asked once more for the entry that is gone, before it left.
  await look(teacher, `list-after-${window}`, [expect.stringContaining('records.single')])
})

test.each(both)('every kind of answer, the layout of a teacher and a file of entries: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  const { page } = teacher
  const { id: section } = await program.db.selectFrom('sections').select('id').where('course_id', '=', course).orderBy('position').executeTakeFirstOrThrow()
  const { id } = await program.db
    .insertInto('activities')
    .values({
      course_id: course,
      section_id: section,
      type: 'database',
      title: `All kinds, ${window}`,
      position: 90,
      is_visible: true,
      created_at: new Date(),
      updated_at: new Date(),
    })
    .returning('id')
    .executeTakeFirstOrThrow()
  await program.db.insertInto('record_sets').values({ activity_id: id, created_at: new Date(), updated_at: new Date() }).execute()
  const kinds = ['text', 'textarea', 'number', 'date', 'menu', 'radio', 'multiselect', 'checkbox', 'url', 'location', 'picture', 'file']
  const choices = ['menu', 'radio', 'multiselect', 'checkbox']
  await program.db
    .insertInto('record_fields')
    .values(
      kinds.map((kind, index) => ({
        ...{ activity_id: id, type: kind, name: `My ${kind}`, position: index + 1, is_required: kind === 'text', created_at: new Date(), updated_at: new Date() },
        choices: choices.includes(kind) ? JSON.stringify([`${kind} one`, `${kind} two`]) : null,
      })),
    )
    .execute()

  await teacher.go(`/activities/${id}/database/entries/create`)
  const picture = await page.screenshot()
  await type(teacher, 'My text', 'The old pier')
  await type(teacher, 'My textarea', 'A *long* story.')
  await type(teacher, 'My number', 'many')
  await type(teacher, 'My date', '2026-03-31')
  await page.getByLabel('My menu').selectOption('menu two')
  await page.getByRole('radio', { name: 'radio one' }).check()
  await page.getByLabel('My multiselect').selectOption(['multiselect one', 'multiselect two'])
  await page.getByRole('checkbox', { name: 'checkbox two' }).check()
  await type(teacher, 'My url', 'https://example.com/pier')
  await type(teacher, 'My location', '51.5074, -0.1278')
  await page.getByLabel('My picture').setInputFiles({ name: 'IMG_0042.png', mimeType: 'image/png', buffer: picture })
  await says(teacher, 'IMG_0042.png')
  await page.getByLabel('My file').setInputFiles({ name: 'tides.txt', mimeType: 'text/plain', buffer: Buffer.from('High at noon') })
  await says(teacher, 'tides.txt')
  await press(teacher, 'Save')
  await says(teacher, /number/i)
  await look(teacher, `kinds-form-${window}`)
  await type(teacher, 'My number', '12.5')
  await press(teacher, 'Save')
  await heading(teacher, 'Single view')
  await page.getByRole('img', { name: 'My picture: The old pier' }).waitFor()
  await says(teacher, 'multiselect one, multiselect two')
  expect(await page.getByRole('link', { name: /51\.5074/ }).getAttribute('href')).toContain('mlat=51.5074&mlon=-0.1278')
  await look(teacher, `kinds-entry-${window}`)

  // Change it, and take a file away.
  await press(teacher, /^Actions for the entry of/)
  await choose(teacher, 'Edit')
  await heading(teacher, 'Edit entry')
  expect(await page.getByLabel('My number').inputValue()).toBe('12.5')
  await says(teacher, 'Now: IMG_0042.png. A new file replaces it.')
  await page.getByLabel('Remove tides.txt').check()
  await look(teacher, `kinds-edit-${window}`)
  await press(teacher, 'Save')
  await heading(teacher, 'Single view')
  await expect.poll(() => page.getByText('tides.txt').count()).toBe(0)

  // Two in a row.
  await teacher.go(`/activities/${id}/database/entries/create`)
  await type(teacher, 'My text', 'A lighthouse')
  await press(teacher, 'Save and add another')
  await says(teacher, 'Entry saved.')
  await expect.poll(() => page.getByLabel('My text', { exact: true }).inputValue()).toBe('')
  await heading(teacher, 'Add entry')

  // A layout of one's own.
  await teacher.go(`/activities/${id}/database/templates`)
  await press(teacher, 'Fill in all fields')
  await sure(teacher, 'Fill in all fields')
  await type(teacher, 'List view template', '## [[My text]]\n\n[[My picture]]\n\nSeen on [[My date]] by ##author##. [[My textarea]]')
  await press(teacher, 'Save')
  await says(teacher, 'Templates saved.')
  await page.getByRole('region', { name: 'List view, as saved' }).waitFor()
  await look(teacher, `templates-${window}`)
  await teacher.go(`/activities/${id}`)
  await heading(teacher, 'The old pier')
  await page.locator('em', { hasText: 'long' }).waitFor()
  await says(teacher, '31 Mar 2026')
  await look(teacher, `kinds-list-${window}`)

  // The fields and layouts in a file, and back in.
  await teacher.go(`/activities/${id}/database/presets`)
  const [preset] = await Promise.all([page.waitForEvent('download'), follow(teacher, 'Save as preset file')])
  await page.getByLabel('Preset file').setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: await readFile(await preset.path()) })
  await says(teacher, 'mine.json')
  await press(teacher, 'Import preset')
  await says(teacher, 'Templates in the file replace yours. Import it?')
  await sure(teacher, 'Import preset')
  await says(teacher, 'Preset used. All its fields were here already.')
  await heading(teacher, 'Fields')
  await look(teacher, `kinds-fields-${window}`)

  // Entries from a file: a mistake first.
  await teacher.go(`/activities/${id}`)
  await press(teacher, 'Actions')
  await choose(teacher, 'Import entries')
  await heading(teacher, 'Import entries')
  const csv = (text: string) => page.getByLabel('CSV file').setInputFiles({ name: 'entries.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
  await csv('My text,My number\nA buoy,3\n,x\n')
  await says(teacher, 'entries.csv')
  await press(teacher, 'Import')
  await says(teacher, /Row 3/)
  await look(teacher, `import-${window}`, ['400: /api/records.importRows'])
  await csv('My text,My number\nA buoy,3\nA net,4\n')
  await page.getByText(/Row 3/).waitFor({ state: 'detached' })
  await press(teacher, 'Import')
  await says(teacher, '2 entries added.')
  await says(teacher, '4 entries.')

  const [download] = await Promise.all([page.waitForEvent('download'), press(teacher, 'Actions').then(() => choose(teacher, 'Export entries'))])
  expect(download.suggestedFilename()).toMatch(/\.csv$/)
  await look(teacher, `kinds-all-${window}`)
})

test('the pages fit a small window', long, async () => {
  const teacher = await program.open('teacher', { width: 320 })
  const { id } = await program.db.selectFrom('records').select('id').where('activity_id', '=', sightings).orderBy('id').executeTakeFirstOrThrow()
  const at = `/activities/${sightings}`
  for (const path of ['', '/edit', '/database/fields', '/database/templates', '/database/presets', '/database/entries', '/database/entries/create', '/database/entries/import']) {
    await teacher.go(at + path)
    await look(teacher, `small${path.replaceAll('/', '-')}`)
  }
  await teacher.go(`${at}/database/entries/${id}#comments`)
  await look(teacher, 'small-entry')
})
