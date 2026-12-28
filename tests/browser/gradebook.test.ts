import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
/** Introduction to Astronomy, with an essay, a quiz and a paper exam. */
let course: number
let book: string
beforeAll(async () => {
  program = await startProgram()
  course = (await program.db.selectFrom('courses').select('id').where('code', '=', 'AST-101').executeTakeFirstOrThrow()).id
  book = `/courses/${course}/grades`
}, 600_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/gradebook.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const button = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first()
const press = (visit: Visit, name: string | RegExp) => button(visit, name).click()
const field = ({ page }: Visit, label: string) => page.getByLabel(label, { exact: true })
const choose = async (visit: Visit, menu: string, name: string) => {
  await press(visit, menu)
  await visit.page.getByRole('menuitem', { name, exact: true }).click()
}
/** The answer to a question of the site. */
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const table = ({ page }: Visit, name: string) => page.getByRole('region', { name })
const row = (visit: Visit, name: string, cell: string) => table(visit, name).getByRole('row').filter({ hasText: cell }).first()
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

const idOf = async (title: string) =>
  (
    await program.db
      .selectFrom('grade_items')
      .leftJoin('activities', 'activities.id', 'grade_items.activity_id')
      .select('grade_items.id')
      .where('grade_items.course_id', '=', course)
      .where((eb) => eb.or([eb('grade_items.title', '=', title), eb('activities.title', '=', title)]))
      .executeTakeFirstOrThrow()
  ).id
const student = async (who: string) => program.db.selectFrom('users').select(['id', 'name']).where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow()

/** Opens "Add grade item" and saves one. */
const addItem = async (visit: Visit, title: string, scale?: string) => {
  await press(visit, 'Add grade item')
  await field(visit, 'Item name').fill(title)
  if (scale) {
    await field(visit, 'Grade type').selectOption('Scale')
    await field(visit, 'Scale').selectOption({ label: scale })
  }
  await press(visit, 'Save')
  await says(visit, 'Grade item saved.')
  await visit.page.getByRole('dialog').waitFor({ state: 'detached' })
}
const editMode = ({ page }: Visit) => page.getByRole('switch', { name: 'Edit mode' }).click()

test.each(both)('a teacher types marks in the table: %s', long, async (window, size) => {
  const oral = `Oral test, ${window}`
  const teacher = await program.open('teacher', size)
  const mark = (who: string, item = oral) => field(teacher, `${item}, ${who}`)
  await teacher.go(book)
  await addItem(teacher, oral)
  await addItem(teacher, `Talks, ${window}`, 'Taking part: Rarely, Sometimes, Often')
  await editMode(teacher)

  // Enter saves and goes down. What cannot be a mark stays in its cell, with the reason.
  await mark('Amara Osei').fill('150')
  await mark('Amara Osei').press('Enter')
  await says(teacher, 'Enter a mark from 0 to 100, with up to 2 decimals.')
  expect(await mark('Ben Carter').evaluate((input) => input === document.activeElement)).toBe(true)
  await look(teacher, `table-error-${window}`, ['400: /api/gradebook.mark'])
  await mark('Amara Osei').press('Escape')
  expect(await mark('Amara Osei').inputValue()).toBe('')
  await mark('Amara Osei').fill('64.5')
  await mark('Amara Osei').press('ArrowDown')
  await says(teacher, `Saved 64.5: Amara Osei, ${oral}.`)
  await mark('Ben Carter').fill('80')
  await mark('Ben Carter').press('Shift+Enter')
  await says(teacher, `Saved 80: Ben Carter, ${oral}.`)
  expect(await mark('Amara Osei').inputValue()).toBe('64.5')
  await mark('Ben Carter', `Talks, ${window}`).selectOption('Often')
  await says(teacher, `Saved Often: Ben Carter, Talks, ${window}.`)

  // The dialog about one mark.
  await press(teacher, `By Tomas Reyes Open details: ${oral}, Ben Carter`)
  await field(teacher, 'Mark out of 100').fill('90')
  await field(teacher, 'Feedback').fill('Clear and **calm**.')
  await field(teacher, 'Excluded: leave this grade out of the totals').check()
  await field(teacher, 'Hidden: this student cannot see it').check()
  await field(teacher, 'Hidden until').waitFor()
  await look(teacher, `mark-dialog-${window}`)
  await press(teacher, 'Save mark')
  await says(teacher, 'Mark saved.')
  await says(teacher, 'Hidden, Excluded')
  expect(await mark('Ben Carter').inputValue()).toBe('90')

  await choose(teacher, `Actions for ${oral}`, 'Give 0 to everyone without a mark')
  await agree(teacher, 'Give 0 to everyone without a mark')
  await says(teacher, '3 students were given 0.')
  await choose(teacher, `Actions for ${oral}`, 'Hide marks from students')
  await says(teacher, 'Not released')
  await choose(teacher, `Actions for ${oral}`, 'Lock grades')
  await expect.poll(() => mark('Ben Carter').count()).toBe(0)
  await choose(teacher, `Actions for ${oral}`, 'Sort by this grade')
  await look(teacher, `table-editing-${window}`)
  await choose(teacher, `Actions for ${oral}`, 'Collapse')
  await press(teacher, `Show the column ${oral}`)
  await button(teacher, `Actions for ${oral}`).waitFor()

  await field(teacher, 'Search students').fill('nobody at all')
  await says(teacher, 'Nobody matches')
  await field(teacher, 'Search students').fill('ella')
  await expect.poll(() => table(teacher, 'Marks for').getByRole('row').filter({ hasText: '@noodle.test' }).count()).toBe(1)
  await look(teacher, `table-search-${window}`)
})

test.each(both)('a teacher sets the gradebook up: %s', long, async (window, size) => {
  const [talks, projects] = [`Talks, ${window}`, `Projects, ${window}`]
  const teacher = await program.open('teacher', size)
  await teacher.go(`${book}/setup`)
  await press(teacher, 'Add category')
  await press(teacher, 'Save')
  await says(teacher, 'Enter a name.')
  await field(teacher, 'Category name').fill(projects)
  await field(teacher, 'Aggregation').selectOption('Weighted mean of grades')
  await field(teacher, 'Maximum grade of the total').waitFor()
  await look(teacher, `category-dialog-${window}`)
  await press(teacher, 'Save')
  await says(teacher, 'Category saved.')
  await teacher.page.getByRole('dialog').waitFor({ state: 'detached' })

  await press(teacher, 'Move')
  await says(teacher, 'Tick the rows to move first.')
  await field(teacher, `Select ${talks}`).check()
  await field(teacher, 'Move selected items to').selectOption(projects)
  await press(teacher, 'Move')
  await says(teacher, 'Moved.')
  await field(teacher, `Weight of ${projects}`).fill('25')
  await field(teacher, `Weight of ${talks}`).fill('2')
  await press(teacher, 'Save changes')
  await says(teacher, 'Weights saved.')
  await expect.poll(() => row(teacher, 'Grade items and categories', talks).innerText()).toContain('100.00%')
  expect(await field(teacher, `Weight of ${projects}`).inputValue()).toBe('25')
  await look(teacher, `setup-${window}`, ['400: /api/gradebook.moveTo'])

  // The weight in the dialog wins over one that waits in the table.
  await field(teacher, `Weight of ${talks}`).fill('5')
  await choose(teacher, `Actions for ${talks}`, 'Edit grade item')
  await field(teacher, 'Weight').fill('3')
  await teacher.page.getByText('Display, hiding and locking').click()
  await field(teacher, 'Released: students can see their marks').uncheck()
  await field(teacher, 'Hidden until').fill('2030-05-01T09:00')
  await look(teacher, `item-dialog-${window}`)
  await press(teacher, 'Save')
  await says(teacher, /Hidden until 1 May 2030/)
  await expect.poll(() => field(teacher, `Weight of ${talks}`).inputValue()).toBe('3')
  await choose(teacher, 'Actions for Course total', 'Edit course total')
  await field(teacher, 'Show grades in this course as').waitFor()
  await look(teacher, `total-dialog-${window}`)
  await teacher.page.keyboard.press('Escape')
  await choose(teacher, `Actions for ${projects}`, 'Move up')
  await choose(teacher, `Actions for ${projects}`, 'Delete category')
  await agree(teacher, 'Delete category')
  await says(teacher, 'Category deleted. What was inside moved up.')
  await expect.poll(() => field(teacher, `Weight of ${projects}`).count()).toBe(0)
  await look(teacher, `setup-after-${window}`)
})

test.each(both)('all grades of one item in one form: %s', long, async (window, size) => {
  const talks = `Talks, ${window}`
  const teacher = await program.open('teacher', size)
  await teacher.go(`${book}/single`)
  await field(teacher, 'Grade item').selectOption(talks)
  await field(teacher, 'With').selectOption('Sometimes')
  await press(teacher, 'Insert')
  await agree(teacher, 'Insert')
  await says(teacher, '4 grades filled.')

  // Somebody else changes a mark while it is being typed.
  await field(teacher, 'Grade: Dev Patel').selectOption('Often')
  await field(teacher, 'Feedback: Ella Novak').fill('Speak up.')
  await says(teacher, 'Save your changes first.')
  const dev = await student('student4')
  await program.db
    .updateTable('grades')
    .set({ points: 1 })
    .where('user_id', '=', dev.id)
    .where('grade_item_id', '=', await idOf(talks))
    .execute()
  await press(teacher, 'Save changes')
  await says(teacher, 'Somebody else changed this grade to Rarely. Save again to use yours.')
  await look(teacher, `single-error-${window}`, ['400: /api/gradebook.saveSingle'])
  await expect
    .poll(async () => {
      await press(teacher, 'Save changes')
      return teacher.page.getByText('Saved. 2 grades changed.').count()
    })
    .toBeGreaterThan(0)
  await teacher.go(`${book}/single?student=${dev.id}`)
  await expect.poll(() => field(teacher, `Grade: ${talks}`).inputValue()).toBe('3')
  expect((await teacher.problems()).filter((problem) => !problem.endsWith('/api/gradebook.saveSingle'))).toEqual([])
})

test.each(both)('scales, letters and learning outcomes: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`${book}/scales`)
  await press(teacher, 'Add a scale')
  await field(teacher, 'Name').fill(`Effort, ${window}`)
  await field(teacher, 'Words').fill('Low')
  await press(teacher, 'Save')
  await says(teacher, 'Write at least two different words, one on each line.')
  await field(teacher, 'Words').fill('Low\nHigh')
  await look(teacher, `scale-dialog-${window}`)
  await press(teacher, 'Save')
  await says(teacher, 'Scale saved.')
  await press(teacher, `Delete Effort, ${window}`)
  await agree(teacher, 'Delete')
  await says(teacher, 'Scale deleted.')

  await teacher.go(`${book}/letters`)
  await field(teacher, 'Use different letters in this course').check()
  await press(teacher, 'Add a letter')
  await teacher.page
    .getByLabel(/^Letter \d+$/)
    .last()
    .fill('A+')
  await teacher.page
    .getByLabel(/^Lowest percentage/)
    .last()
    .fill('93')
  await press(teacher, 'Save changes')
  await says(teacher, 'This percentage is there twice.')
  await look(teacher, `letters-error-${window}`)
  await teacher.page
    .getByLabel(/^Lowest percentage/)
    .last()
    .fill('97.5')
  await press(teacher, 'Save changes')
  await says(teacher, 'Grade letters saved.')
  await expect.poll(() => field(teacher, 'Letter 1').inputValue()).toBe('A+')
  await field(teacher, 'Use different letters in this course').uncheck()
  await press(teacher, 'Save changes')
  await says(teacher, 'This course uses the site letters.')

  await teacher.go(`${book}/outcomes`)
  await press(teacher, 'Add outcome')
  await field(teacher, 'Full name').fill('Reads a star map')
  await field(teacher, 'Short name').fill(`MAP ${window}`)
  await field(teacher, 'Moon diary').check()
  await look(teacher, `outcome-dialog-${window}`)
  await press(teacher, 'Save')
  await says(teacher, 'Learning outcome saved.')
  await row(teacher, 'Learning outcomes', `MAP ${window}`).getByRole('link', { name: 'Moon diary' }).waitFor()
  await look(teacher, `outcomes-${window}`)
})

test.each(both)('grades to and from a file: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`${book}/export-options`)
  await field(teacher, 'Moon diary').uncheck()
  await field(teacher, 'Include feedback').check()
  const [download] = await Promise.all([teacher.page.waitForEvent('download'), teacher.page.getByRole('link', { name: 'Download' }).click()])
  const text = readFileSync(await download.path(), 'utf8')
  expect(text).toContain('"Final paper exam (100)"')
  expect(text).not.toContain('Moon diary')

  await teacher.go(`${book}/import`)
  await press(teacher, 'Continue')
  await says(teacher, 'Choose a file.')
  const file = (content: string) => ({ name: 'marks.csv', mimeType: 'text/csv', buffer: Buffer.from(content) })
  await field(teacher, 'File').setInputFiles(file(`Email,"Map work, ${window} (20)"\nstudent1@noodle.test,17\nstudent2@noodle.test,30\n`))
  await says(teacher, 'marks.csv')
  await press(teacher, 'Continue')
  await says(teacher, '2 students in the file.')
  await teacher.page.getByLabel(/^What Map work/).selectOption('A new grade item')
  await look(teacher, `import-${window}`)
  await press(teacher, 'Import grades')
  await says(teacher, 'Nothing was imported.')
  await look(teacher, `import-error-${window}`, ['400: /api/gradebook.saveImport'])
  await press(teacher, 'Cancel')
  await field(teacher, 'File').setInputFiles(file(`Email,"Map work, ${window} (20)"\nstudent1@noodle.test,17\nstudent2@noodle.test,12\n`))
  await says(teacher, 'marks.csv')
  await press(teacher, 'Continue')
  await teacher.page.getByLabel(/^What Map work/).selectOption('A new grade item')
  await press(teacher, 'Import grades')
  await says(teacher, '2 grades imported.')
  await look(teacher, `import-done-${window}`)
})

test.each(both)('every page: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  const { id, name } = await student('student1')
  const exam = await idOf('Final paper exam')
  const pages = {
    '': 'Marks for Introduction to Astronomy',
    '/history': 'Grade history',
    '/summary': 'Grade summary',
    '/outcomes': 'Learning outcomes',
    [`/single?item=${exam}`]: 'Grades for Final paper exam',
    [`/single?student=${id}`]: `Grades for ${name}`,
    [`/user?student=${id}`]: `Grades of ${name}`,
    '/setup': 'Grade items and categories',
    '/letters': 'Grade letters',
    '/scales': 'Site scales',
  }
  for (const [address, label] of Object.entries(pages)) {
    await teacher.go(book + address)
    await table(teacher, label).waitFor()
    await look(teacher, `teacher${address.replaceAll(/\W+/g, '-')}-${window}`)
  }
  for (const [address, text] of Object.entries({ '/user': 'Choose a student', '/user?student=all': name, '/single': 'Choose a grade item or a student' })) {
    await teacher.go(book + address)
    await teacher.page.getByText(text, { exact: true }).last().waitFor()
    await look(teacher, `teacher${address.replaceAll(/\W+/g, '-')}-start-${window}`)
  }
  await teacher.go(`${book}/export-options`)
  await teacher.page.getByRole('link', { name: 'Download' }).waitFor()
  await look(teacher, `teacher-export-${window}`)
  await teacher.go('/grades')
  await table(teacher, 'Courses you mark').waitFor()
  await look(teacher, `overview-teacher-${window}`)

  const amara = await program.open('student1', size)
  await amara.go('/grades')
  await amara.page.getByRole('link', { name: 'Introduction to Astronomy' }).last().click()
  await says(amara, /Total so far:/)
  await look(amara, `my-grades-${window}`)
  await amara.go(`${book}/outcomes`)
  await table(amara, 'Learning outcomes').waitFor()
  await look(amara, `outcomes-student-${window}`)
  // The gradebook itself is for staff.
  await amara.go(book)
  await amara.page.getByRole('heading', { level: 1, name: 'You cannot open this page' }).waitFor()
  await look(amara, `refused-${window}`, ['403: /api/gradebook.about'])

  const admin = await program.open('admin', size)
  await admin.go('/admin/scales')
  await table(admin, 'Site scales').waitFor()
  await look(admin, `site-scales-${window}`)
  await admin.go('/admin/grade-letters')
  await table(admin, 'Grade letters').waitFor()
  await look(admin, `site-letters-${window}`)
})
