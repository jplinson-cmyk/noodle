import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { runWaiting } from '../../server/core/jobs.ts'
import { encrypt } from '../../server/core/secret.ts'
import '../../server/modules/index.ts'
import { runFolder } from '../kit/env.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
/** The first course of the demo data has conditions for finishing it, the other one has none. */
let course: number
let other: number
beforeAll(async () => {
  program = await startProgram()
  const rows = await program.db.selectFrom('courses').select('id').orderBy('id').execute()
  ;[course, other] = rows.map((row) => row.id) as [number, number]
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/courses.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname))
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const search = ({ page }: Visit, text: string) => page.getByRole('searchbox', { name: 'Search', exact: true }).fill(text)
/** Every part of a long form. */
const unfold = ({ page }: Visit) =>
  page.locator('main details').evaluateAll((all) => {
    for (const one of all as HTMLDetailsElement[]) one.open = true
  })
/** The kit's own question before something that cannot be taken back. */
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
/** The program of these tests has no worker, so this does what waits, with the files of the program. */
const work = async () => {
  config.storage = path.join(runFolder, `browser-${process.pid}`)
  await runWaiting(program.db)
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a manager finds, makes, changes, deletes and restores a course: %s', long, async (window, size) => {
  const name = `Tides, ${window}`
  const admin = await program.open('admin', size)
  await admin.go('/courses')
  await title(admin, 'Courses')
  await look(admin, `catalogue-${window}`)
  await search(admin, 'no course like this')
  await says(admin, 'Try a different search or filter.')
  await look(admin, `catalogue-empty-${window}`)

  await admin.page.getByRole('link', { name: 'Add a new course' }).click()
  await title(admin, 'Add a new course')
  await press(admin, 'Create course')
  await says(admin, 'Enter the full name of the course.')
  await look(admin, `create-mistake-${window}`)
  await type(admin, 'Course full name', name)
  await type(admin, 'Course short name', `TIDE-${window}`)
  await admin.page.getByLabel('Course category', { exact: true }).selectOption({ index: 1 })
  await admin.page.getByLabel('Course visibility', { exact: true }).selectOption('Show')
  await unfold(admin)
  await type(admin, 'Number of sections', '2')
  await look(admin, `create-${window}`)
  await press(admin, 'Create course')
  await at(admin, /^\/courses\/\d+\/participants$/)
  const id = Number(new URL(admin.page.url()).pathname.split('/')[2])
  await admin.problems()

  await admin.go(`/courses/${id}/settings`)
  await title(admin, 'Edit course settings')
  await unfold(admin)
  await admin.page.getByLabel('Course image').setInputFiles({ name: 'wave.png', mimeType: 'image/png', buffer: await admin.page.screenshot() })
  await admin.page.getByRole('button', { name: 'Remove wave.png' }).waitFor()
  await press(admin, 'Turn on and make a key')
  await says(admin, 'Page where students type the key')
  await look(admin, `settings-${window}`)
  await press(admin, 'Save and return')
  await at(admin, /^\/courses$/)
  await search(admin, name)
  await admin.page.getByRole('link', { name: `Open ${name}` }).waitFor()
  await look(admin, `catalogue-cover-${window}`)

  await admin.go(`/courses/${id}/settings`)
  await unfold(admin)
  await press(admin, 'Remove image')
  await says(admin, 'Cover image removed.')
  await press(admin, 'Delete course')
  await agree(admin, 'Delete course')
  await at(admin, /^\/courses$/)
  await admin.page.getByLabel('Status', { exact: true }).selectOption('Deleted')
  await press(admin, `Restore ${name}`)
  await says(admin, 'Course restored.')
  // The page of the settings asked once more about the course that had just gone.
  await admin.problems()
  await look(admin, `catalogue-deleted-${window}`)
})

test.each(both)('a teacher saves the settings: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${other}/settings`)
  await unfold(teacher)
  await teacher.page.getByText('A site manager can move the course to another category.').waitFor()
  await teacher.page.getByLabel('Format', { exact: true }).selectOption('Single activity')
  await press(teacher, 'Save and display')
  await says(teacher, 'Choose the activity this course opens.')
  await look(teacher, `settings-teacher-${window}`, ['400: /api/courses.save'])
  await teacher.page.getByLabel('Format', { exact: true }).selectOption('Custom sections')
  await type(teacher, 'Course ID number', window)
  await press(teacher, 'Save and display')
  await at(teacher, new RegExp(`^/courses/${other}$`))
  await says(teacher, 'Course saved.')
  await teacher.problems()
})

test.each(both)('somebody joins with a key: %s', long, async (window, size) => {
  const { category_id } = await program.db.selectFrom('courses').select('category_id').where('id', '=', course).executeTakeFirstOrThrow()
  const name = `Open sea, ${window}`
  const { id } = await program.db
    .insertInto('courses')
    .values({ category_id, title: name, code: `SEA-${window}`, summary: 'For **everybody**.', is_published: true, self_enrolment: true, enrolment_key: encrypt('OPENSEA1') })
    .returning('id')
    .executeTakeFirstOrThrow()
  await program.db.insertInto('sections').values({ course_id: id, position: 0, title: '' }).execute()

  const student = await program.open('student1', size)
  await student.go('/courses')
  await student.page.getByRole('link', { name: `Join ${name}` }).click()
  await title(student, name)
  await type(student, 'Enrolment key', 'wrong')
  await press(student, 'Enrol me')
  await says(student, 'That key did not work. Check it with your teacher.')
  await look(student, `join-${window}`, ['400: /api/courses.join'])
  await type(student, 'Enrolment key', 'opensea1')
  await press(student, 'Enrol me')
  await at(student, new RegExp(`^/courses/${id}$`))
  await says(student, `You have joined ${name}.`)
  await student.problems()
  // Whoever is in it goes on to the course at once.
  await student.go(`/courses/${id}/join`)
  await at(student, new RegExp(`^/courses/${id}$`))
})

test.each(both)('a guest looks around with a password: %s', long, async (window, size) => {
  const { category_id } = await program.db.selectFrom('courses').select('category_id').where('id', '=', course).executeTakeFirstOrThrow()
  const name = `Open house, ${window}`
  const { id } = await program.db
    .insertInto('courses')
    .values({ category_id, title: name, code: `HOUSE-${window}`, is_published: true })
    .returning('id')
    .executeTakeFirstOrThrow()
  await program.db.insertInto('sections').values({ course_id: id, position: 0, title: '' }).execute()
  await program.db
    .insertInto('enrolment_methods')
    .values({ course_id: id, type: 'guest', enabled: true, settings: encrypt(JSON.stringify({ password: 'low tide' })) })
    .execute()
  await program.db
    .insertInto('settings')
    .values({ key: 'allow_guest_access', value: 'true' })
    .onConflict((row) => row.column('key').doUpdateSet({ value: 'true' }))
    .execute()

  const student = await program.open('student1', size)
  await student.go(`/courses/${id}/join`)
  await title(student, name)
  await type(student, 'Password', 'high tide')
  await press(student, 'Continue as a guest')
  await says(student, 'That password did not work.')
  await look(student, `guest-${window}`, ['400: /api/courses.visit'])
  await type(student, 'Password', 'low tide')
  await press(student, 'Continue as a guest')
  await at(student, new RegExp(`^/courses/${id}$`))
  await title(student, name)
  await student.problems()
})

test.each(both)('what finishes a course, and who got there: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${course}/completion`)
  await title(teacher, 'Course completion')
  await unfold(teacher)
  await teacher.page.getByLabel('Student must stay enrolled until a date').check()
  await press(teacher, 'Save changes')
  await says(teacher, 'Enter a date and time.')
  await look(teacher, `completion-${window}`)
  await teacher.page.getByLabel('Student must stay enrolled until a date').uncheck()
  await teacher.page.getByLabel('Student marks the course complete').check()
  await press(teacher, 'Save changes')
  await at(teacher, new RegExp(`^/courses/${course}$`))
  await says(teacher, /^Course completion saved\./)

  await teacher.go(`/courses/${course}/reports/completion`)
  await title(teacher, 'Course completion report')
  await look(teacher, `completion-report-${window}`)
  const download = teacher.page.waitForEvent('download')
  await teacher.page.getByRole('link', { name: 'Download as CSV' }).click()
  expect((await download).suggestedFilename()).toMatch(/-completion\.csv$/)
  await search(teacher, 'nobody like this')
  await says(teacher, 'Try another name.')

  const student = await program.open(window === 'phone' ? 'student2' : 'student3', size)
  await student.go(`/courses/${course}`)
  await student.page.getByRole('button', { name: 'Mark course complete' }).waitFor()
  await look(student, `status-${window}`)
  await student.go(`/courses/${course}/completion/mine`)
  await title(student, 'Course completion')
  await look(student, `my-completion-${window}`)
  await press(student, 'Mark course complete')
  await agree(student, 'Mark course complete')
  await says(student, 'You marked this course as complete.')
  await student.page.getByRole('button', { name: 'Mark course complete' }).waitFor({ state: 'detached' })
  await look(student, `my-completion-done-${window}`)
})

test.each(both)('sections and activities of one course go into another: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${other}/import`)
  await title(teacher, 'Import')
  await press(teacher, 'Next')
  await says(teacher, 'Choose a course to import from.')
  await look(teacher, `import-1-${window}`)
  await teacher.page.getByRole('radio').first().check()
  await press(teacher, 'Next')
  await teacher.page.getByLabel('Include groups and groupings').waitFor()
  await look(teacher, `import-2-${window}`)
  await teacher.page.getByLabel('Include groups and groupings').check()
  await press(teacher, 'Previous')
  await press(teacher, 'Next')
  await expect.poll(() => teacher.page.getByLabel('Include groups and groupings').isChecked()).toBe(true)
  // Enter and a double click go one step on, not past the last look.
  await teacher.page.getByLabel('Include groups and groupings').press('Enter')
  await says(teacher, 'Select none')
  await press(teacher, 'Previous')
  await teacher.page.getByRole('button', { name: 'Next', exact: true }).dblclick()
  await press(teacher, 'Select none')
  await press(teacher, 'Next')
  await says(teacher, 'Choose at least one section.')
  await teacher.page.getByRole('checkbox', { name: 'Practise', exact: true }).check()
  await look(teacher, `import-3-${window}`)
  await press(teacher, 'Select all')
  await press(teacher, 'Next')
  await says(teacher, 'Student work, marks and posts are never copied.')
  await look(teacher, `import-4-${window}`)
  await press(teacher, 'Perform import')
  await says(teacher, 'The import is running.')
  // One that fails: what was chosen is still there for the next try.
  await program.db.updateTable('course_copies').set({ settings: '{}' }).where('status', '=', 'queued').execute()
  await work()
  await says(teacher, 'The import did not work, and nothing was added.')
  await says(teacher, /hidden sections, groups$/)
  await press(teacher, 'Perform import')
  await says(teacher, 'The import is running.')
  await work()
  await says(teacher, /^Import finished: \d+ sections and \d+ activities were added\.$/)
  await look(teacher, `import-done-${window}`)
  // The number of the import is in the address, so the result is there again after a reload.
  await teacher.page.reload()
  await says(teacher, /^Import finished/)
  await teacher.page.getByRole('link', { name: 'Continue' }).click()
  await at(teacher, new RegExp(`^/courses/${other}$`))
  await teacher.problems()
})

test.each(both)('a manager copies a course, and empties the copy: %s', long, async (window, size) => {
  const admin = await program.open('admin', size)
  await admin.go(`/courses/${course}/copy`)
  await title(admin, 'Copy course')
  await type(admin, 'Course full name', `Second round, ${window}`)
  await type(admin, 'Course short name', `ROUND-${window}`)
  await look(admin, `copy-${window}`)
  await press(admin, 'Copy and view')
  await says(admin, 'The new course opens here as soon as it is ready.')
  await work()
  await admin.page.waitForURL((url) => /^\/courses\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${course}`))
  const copy = Number(new URL(admin.page.url()).pathname.split('/')[2])
  await title(admin, `Second round, ${window}`)
  await look(admin, `copy-opened-${window}`)
  await admin.go(`/courses/${course}/copy`)
  await admin.page.getByRole('cell', { name: 'Complete' }).first().waitFor()
  await look(admin, `copy-list-${window}`)

  await admin.go(`/courses/${copy}/reset`)
  await title(admin, 'Reset course')
  await press(admin, 'Reset course')
  await says(admin, 'Choose something to reset.')
  await unfold(admin)
  await admin.page.getByLabel('Delete course events').check()
  await admin.page.getByLabel('Delete all grades').check()
  await admin.page.getByLabel(/^Students \(/).check()
  await look(admin, `reset-${window}`)
  await press(admin, 'Reset course')
  const question = admin.page.getByRole('dialog')
  await question.getByText('delete the course events').waitFor()
  await look(admin, `reset-sure-${window}`)
  await question.getByRole('textbox').fill('wrong')
  await question.getByRole('button', { name: 'Reset course' }).click()
  await says(admin, 'Type the course short name exactly as shown.')
  await admin.problems()
  await question.getByRole('textbox').fill(`ROUND-${window}`)
  await question.getByRole('button', { name: 'Reset course' }).click()
  await admin.page.getByRole('region', { name: 'Result of the reset' }).waitFor()
  await look(admin, `reset-done-${window}`)
})

test('every page fits a small window', long, async () => {
  const admin = await program.open('admin', { width: 320 })
  for (const path of ['/courses', '/courses/create', ...['settings', 'completion', 'reports/completion', 'import', 'copy', 'reset'].map((page) => `/courses/${course}/${page}`)]) {
    await admin.go(path)
    await unfold(admin)
    await look(admin, `small${path.replaceAll('/', '-')}`)
  }
})
