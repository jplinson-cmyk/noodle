import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let course: number
beforeAll(async () => {
  program = await startProgram()
  course = (await program.db.selectFrom('activities').select('course_id').where('type', '=', 'page').executeTakeFirstOrThrow()).course_id
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/resources.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name }).waitFor()
const at = ({ page }: Visit, path: RegExp) => page.waitForURL((url) => path.test(url.pathname + url.hash))
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a teacher adds a page and a link, and a student reads them: %s', long, async (window, size) => {
  const name = `High water, ${window}`
  const teacher = await program.open('teacher', size)
  const { create } = await place()
  await teacher.go(`${create}/page`)
  await title(teacher, 'Add Page')

  // A mistake stands at its field, and the page goes there.
  await type(teacher, 'Name', name)
  await press(teacher, 'Save and display')
  await teacher.page.getByText('Write some content or add an image.').waitFor()
  await look(teacher, `new-page-${window}`, ['400: /api/content.create'])
  await type(teacher, 'Page content', 'The Moon **pulls** the sea.')
  await teacher.page.getByRole('radio', { name: 'View the activity' }).check()
  await press(teacher, 'Save and display')
  await title(teacher, name)
  await teacher.page.locator('strong', { hasText: 'pulls' }).waitFor()
  await look(teacher, `page-${window}`)

  await teacher.page.getByRole('link', { name: 'Settings', exact: true }).click()
  await title(teacher, `Edit ${name}`)
  await type(teacher, 'Description', 'Twice a day.')
  await teacher.page.getByLabel('Show the description on the course page').check()
  await press(teacher, 'Save and return to course')
  await at(teacher, new RegExp(`^/courses/${course}#activity-\\d+$`))
  await expect
    .poll(() =>
      teacher.page
        .getByRole('listitem')
        .filter({ hasText: 'Twice a day.' })
        .first()
        .evaluate((row) => Math.round(row.getBoundingClientRect().top)),
    )
    .toBeLessThan(500)
  await look(teacher, `course-teacher-${window}`)

  await teacher.go(`${create}/link`)
  await type(teacher, 'Name', `Tide tables, ${window}`)
  await type(teacher, 'External URL', `${program.url}/up`)
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('link', { name: `Open ${program.url}/up` }).waitFor()
  await look(teacher, `link-${window}`)

  const student = await program.open('student1', size)
  await student.go(`/courses/${course}`)
  const row = student.page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  await row.getByText('Twice a day.').waitFor()
  await row.getByText('To do').waitFor()
  await look(student, `course-student-${window}`)
  await row.getByRole('link', { name }).click()
  await title(student, name)
  await student.page.getByRole('button', { name: /^Done/ }).waitFor()
  await look(student, `page-student-${window}`)

  // A link opens at once, in a tab of its own.
  await student.go(`/courses/${course}`)
  const tab = student.page.waitForEvent('popup')
  await student.page
    .getByRole('main')
    .getByRole('link', { name: `Tide tables, ${window}` })
    .click()
  expect(new URL((await tab).url()).pathname).toBe('/up')
})

test('a page fits a small window', long, async () => {
  const teacher = await program.open('teacher', { width: 320 })
  const { id } = await program.db.selectFrom('activities').select('id').where('type', '=', 'page').orderBy('id').executeTakeFirstOrThrow()
  for (const path of [`/courses/${course}`, `/activities/${id}`, `/activities/${id}/edit`]) {
    await teacher.go(path)
    await teacher.page.getByRole('heading', { level: 1 }).first().waitFor()
    await look(teacher, `small${path.replaceAll('/', '-')}`)
  }
})

// ---- The other resources. The demo data has one of each, in the course that has the book.

const idOf = async (type: string) => (await program.db.selectFrom('activities').select('id').where('type', '=', type).orderBy('id').executeTakeFirstOrThrow()).id
const place = async () => {
  const { course_id, section_id } = await program.db.selectFrom('activities').select(['course_id', 'section_id']).where('type', '=', 'book').orderBy('id').executeTakeFirstOrThrow()
  return { course: `/courses/${course_id}`, create: `/courses/${course_id}/sections/${section_id}/activities/create` }
}
const choose = ({ page }: Visit, label: string, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => page.getByLabel(label, { exact: true }).setInputFiles(files)
const textFile = (name: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`This is ${name}.`) })
/** Any picture will do, such as one of the page itself. */
const picture = async ({ page }: Visit) => ({ name: 'moon.png', mimeType: 'image/png', buffer: await page.screenshot() })
/** The kit's own question, which every deletion asks first. */
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()

test.each(both)('a file and a folder: %s', long, async (window, size) => {
  const { create } = await place()
  const teacher = await program.open('teacher', size)
  await teacher.go(`${create}/file`)
  await title(teacher, 'Add File')
  await type(teacher, 'Name', `Moon map, ${window}`)
  await press(teacher, 'Save and display')
  await teacher.page.getByText('Choose a file.').waitFor()
  await look(teacher, `new-file-${window}`, ['400: /api/content.create'])
  await choose(teacher, 'File', await picture(teacher))
  await teacher.page.getByRole('button', { name: 'Remove moon.png' }).waitFor()
  await teacher.page.locator('summary', { hasText: 'Appearance' }).click()
  await teacher.page.getByLabel('Show size').check()
  await teacher.page.getByLabel('Show type').check()
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('img', { name: `Moon map, ${window}` }).waitFor()
  await teacher.page.getByText('PNG', { exact: true }).waitFor()
  await teacher.page.getByRole('link', { name: /^Open moon.png/ }).waitFor()
  await look(teacher, `file-${window}`)

  await teacher.go(`${create}/folder`)
  await type(teacher, 'Name', `Week plans, ${window}`)
  await choose(teacher, 'Add files', textFile('monday.txt'), textFile('tuesday.txt'))
  await teacher.page.getByRole('button', { name: 'Remove tuesday.txt' }).waitFor()
  await teacher.page.locator('summary', { hasText: 'Appearance' }).click()
  await teacher.page.getByLabel('Display folder contents').selectOption('Inline on the course page')
  await look(teacher, `new-folder-${window}`)
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('link', { name: 'monday.txt' }).waitFor()
  await teacher.page.getByRole('link', { name: 'Edit files' }).click()

  await choose(teacher, 'Files', await picture(teacher))
  await type(teacher, 'Put them in this sub-folder (optional)', 'Week 1/Pictures')
  await press(teacher, 'Add')
  await teacher.page.getByRole('cell', { name: 'Week 1/Pictures' }).waitFor()
  await press(teacher, 'Rename or move tuesday.txt')
  await type(teacher, 'Name, without the ending .txt', 'wednesday')
  await type(teacher, 'Sub-folder', 'Week 1')
  await look(teacher, `folder-files-${window}`)
  await press(teacher, 'Save')
  await teacher.page.getByRole('link', { name: /^wednesday.txt/ }).waitFor()
  await press(teacher, 'Delete monday.txt')
  await agree(teacher, 'Delete')
  await teacher.page.getByRole('link', { name: /^monday.txt/ }).waitFor({ state: 'detached' })
  await teacher.page.getByRole('link', { name: 'Back to the folder' }).click()
  await teacher.page.getByRole('link', { name: 'wednesday.txt' }).waitFor()
  await look(teacher, `folder-${window}`)
  const download = teacher.page.waitForEvent('download')
  await teacher.page.getByRole('link', { name: 'Download folder' }).click()
  expect((await download).suggestedFilename()).toBe(`week-plans-${window}.zip`)
  await teacher.problems()
})

test.each(both)('a text area with a recording, and the files on the course page: %s', long, async (window, size) => {
  const { course, create } = await place()
  const teacher = await program.open('teacher', size)
  await teacher.go(`${create}/label`)
  await press(teacher, 'Save and return to course')
  await teacher.page.getByText('Write some text, or add a picture or recording.').waitFor()
  await look(teacher, `new-label-${window}`, ['400: /api/content.create'])
  await type(teacher, 'Text', `Look **up** tonight, ${window}.`)
  await choose(teacher, 'Image', await picture(teacher))
  await type(teacher, 'Describe the image for people who cannot see it', 'The full Moon')
  await teacher.page.getByRole('button', { name: 'Remove moon.png' }).waitFor()
  await press(teacher, 'Save and return to course')
  await at(teacher, new RegExp(`^${course}#activity-\\d+$`))
  await teacher.page.getByRole('img', { name: 'The full Moon' }).first().waitFor()

  // Its own address leads to its place on the course page.
  const student = await program.open('student1', size)
  await student.go(`/activities/${await idOf('label')}`)
  await at(student, new RegExp(`^${course}#activity-\\d+$`))
  await student.page.getByText('up', { exact: true }).first().waitFor()
  await look(student, `course-resources-${window}`)
})

test.each(both)('a book is written, read, printed and finished: %s', long, async (window, size) => {
  const { create } = await place()
  const teacher = await program.open('teacher', size)
  await teacher.go(`${create}/book`)
  await type(teacher, 'Name', `Field guide, ${window}`)
  await teacher.page.getByRole('radio', { name: 'Reach the last chapter' }).check()
  await look(teacher, `new-book-${window}`)
  await press(teacher, 'Save and display')
  await teacher.page.getByText('This book has no chapters yet').waitFor()
  await teacher.page.getByRole('link', { name: 'Add chapter' }).click()
  await teacher.page.getByText('The first chapter of a book cannot be a subchapter.').waitFor()
  await press(teacher, 'Save changes')
  await teacher.page.getByText('Enter a title.').waitFor()
  await look(teacher, `new-chapter-${window}`)
  await type(teacher, 'Chapter title', 'Shore')
  await type(teacher, 'Content', 'Sand and **stones**.')
  await press(teacher, 'Save changes')
  await teacher.page.getByRole('heading', { name: '1 Shore' }).waitFor()
  const book = new URL(teacher.page.url()).pathname

  for (const [name, sub] of [
    ['Shells', true],
    ['Sea', false],
  ] as const) {
    await teacher.go(`${book}/chapters/create`)
    await type(teacher, 'Chapter title', name)
    if (sub) await teacher.page.getByLabel('Subchapter').check()
    await type(teacher, 'Content', `About ${name}.`)
    await press(teacher, 'Save changes')
    await teacher.page.getByText(`About ${name}.`).waitFor()
  }

  await teacher.go(book)
  const contents = teacher.page.getByRole('navigation', { name: 'Table of contents' })
  const order = async () => (await contents.getByRole('listitem').allInnerTexts()).map((text) => text.split('\n')[0]?.trim())
  if (!(await teacher.page.getByRole('button', { name: 'Move Sea up' }).isVisible())) await teacher.page.getByRole('switch', { name: 'Edit mode' }).click()
  await teacher.page.getByRole('button', { name: 'Move Sea up' }).waitFor()
  // What leads nowhere cannot be pressed.
  expect(await teacher.page.getByRole('button', { name: 'Move Shore up' }).isDisabled()).toBe(true)
  expect(await teacher.page.getByRole('button', { name: 'Move Shells up' }).isDisabled()).toBe(true)
  await press(teacher, 'Move Sea up')
  await expect.poll(order).toEqual(['1 Sea', '2 Shore', '2.1 Shells'])
  await press(teacher, 'Move Sea down')
  await expect.poll(order).toEqual(['1 Shore', '1.1 Shells', '2 Sea'])
  await press(teacher, 'Hide Shells')
  await teacher.page.getByRole('button', { name: 'Show Shells' }).waitFor()
  await look(teacher, `book-editing-${window}`)
  await press(teacher, 'Show Shells')
  await teacher.page.getByRole('button', { name: 'Hide Shells' }).waitFor()

  const student = await program.open('student1', size)
  await student.go(book)
  await student.page.getByText('Sand and').waitFor()
  await student.page.getByRole('button', { name: /^To do/ }).waitFor()
  await look(student, `book-${window}`)
  await student.page.getByRole('link', { name: /^Next/ }).first().click()
  await student.page.getByText('About Shells.').waitFor()
  await student.page.getByRole('article').getByRole('link', { name: /^Next/ }).click()
  await student.page.getByText('About Sea.').waitFor()
  await student.page.getByRole('button', { name: /^Done/ }).waitFor()
  await look(student, `book-end-${window}`)

  await student.go(`${book}/print`)
  await student.page.getByRole('heading', { name: '1.1 Shells' }).waitFor()
  await look(student, `book-print-${window}`)

  // Whoever deletes the chapter that is open goes to the first one.
  await teacher.page.getByRole('link', { name: '2 Sea', exact: true }).click()
  await teacher.page.getByText('About Sea.').waitFor()
  await press(teacher, 'Delete Sea')
  await agree(teacher, 'Delete')
  await teacher.page.getByText('Sand and').waitFor()
  await expect.poll(order).toEqual(['1 Shore', '1.1 Shells'])

  // With custom titles the headings are the author's own.
  await teacher.go(`${book}/edit`)
  await teacher.page.getByLabel('Custom titles').check()
  await press(teacher, 'Save and display')
  await teacher.page.getByText('Sand and').waitFor()
  expect(await teacher.page.getByRole('heading', { name: 'Shore' }).count()).toBe(0)
})

test.each(both)('a choice is made, changed and read by the teacher: %s', long, async (window, size) => {
  const { create } = await place()
  const teacher = await program.open('teacher', size)
  await teacher.go(`${create}/choice`)
  await type(teacher, 'Name', `Which day, ${window}`)
  await press(teacher, 'Save and display')
  await teacher.page.getByText('Write at least one option.').waitFor()
  await look(teacher, `new-choice-${window}`, ['400: /api/content.create'])
  await teacher.page.getByLabel('Allow choice to be updated').check()
  await teacher.page.getByLabel('Limit the number of responses allowed').check()
  await type(teacher, 'Option 1', 'Monday')
  await type(teacher, 'Limit 1', '1')
  await type(teacher, 'Option 3', 'Friday')
  await press(teacher, 'Add 3 more options')
  await teacher.page.getByLabel('Option 8').waitFor()
  await teacher.page.locator('summary', { hasText: 'Display and results' }).click()
  await teacher.page.getByLabel('Publish results').selectOption('Show results to students after they answer')
  await look(teacher, `choice-form-${window}`)
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('link', { name: 'No responses yet' }).waitFor()
  const choice = new URL(teacher.page.url()).pathname

  const first = await program.open('student1', size)
  await first.go(choice)
  await press(first, 'Save my choice')
  await first.page.getByText('Pick one of the options.').waitFor()
  await look(first, `choice-${window}`, ['400: /api/resources.pick'])
  await first.page.getByRole('radio', { name: 'Monday' }).check()
  await press(first, 'Save my choice')
  await first.page.getByText('Your choice has been saved.', { exact: true }).waitFor()
  await first.page.getByText('Saved: Monday. You can change it while this choice is open.').waitFor()
  await first.page.getByText('One person has answered.').waitFor()
  await look(first, `choice-results-${window}`)

  const second = await program.open('student2', size)
  await second.go(choice)
  expect(await second.page.getByRole('radio', { name: 'Monday (full)' }).isDisabled()).toBe(true)
  await second.page.getByRole('radio', { name: 'Friday' }).check()
  await press(second, 'Save my choice')
  await press(second, 'Remove my choice')
  await agree(second, 'Remove my choice')
  await second.page.getByRole('button', { name: 'Remove my choice' }).waitFor({ state: 'detached' })
  expect(await second.page.getByRole('radio', { name: 'Friday' }).isChecked()).toBe(false)
  await look(second, `choice-removed-${window}`)

  await teacher.page.getByRole('link', { name: 'Settings', exact: true }).waitFor()
  await teacher.go(`${choice}/choice-responses`)
  await teacher.page.getByRole('heading', { level: 2, name: 'Responses' }).waitFor()
  const row = (name: string) => teacher.page.getByRole('row').filter({ has: teacher.page.getByRole('rowheader', { name }) })
  await row('Monday').getByRole('checkbox').check()
  await press(teacher, 'Move selected')
  await teacher.page.getByText('Choose an option.').waitFor()
  await look(teacher, `responses-${window}`)
  await teacher.page.getByLabel('Move the selected responses to').selectOption('Friday')
  await press(teacher, 'Move selected')
  await row('Friday').getByRole('checkbox').check()
  const download = teacher.page.waitForEvent('download')
  await teacher.page.getByRole('link', { name: 'Download as CSV' }).click()
  expect((await download).suggestedFilename()).toBe(`which-day-${window}-responses.csv`)
  await press(teacher, 'Delete selected')
  await agree(teacher, 'Delete selected')
  await teacher.page.getByText('Nobody has answered yet.').waitFor()
})

/** A second of silence. */
function silence() {
  const buffer = Buffer.alloc(44 + 8000, 128)
  buffer.write('RIFF')
  buffer.writeUInt32LE(36 + 8000, 4)
  buffer.write('WAVEfmt ', 8)
  // PCM, one channel, 8000 samples of one byte in a second.
  for (const [at, value] of [16, 0x10001, 8000, 8000, 0x80001].entries()) buffer.writeUInt32LE(value, 16 + 4 * at)
  buffer.write('data', 36)
  buffer.writeUInt32LE(8000, 40)
  return { name: 'silence.wav', mimeType: 'audio/wav', buffer }
}

test.each(both)('a website, a PDF and a sound are shown inside the page: %s', long, async (window, { width }) => {
  const { create } = await place()
  // In the light: what makes a window dark here is a script that also runs inside the PDF viewer, and may not.
  const teacher = await program.open('teacher', { width })
  const start = async (kind: string, name: string) => {
    await teacher.go(`${create}/${kind}`)
    await type(teacher, 'Name', name)
  }
  // The rules of this site must let each of them in; a refusal is an error in the console, which look() finds.
  await start('link', `Tides live, ${window}`)
  await type(teacher, 'External URL', `${program.url}/up`)
  await teacher.page.locator('summary', { hasText: 'Appearance' }).click()
  await teacher.page.getByLabel('Display', { exact: true }).selectOption('Embed: inside its page on this site')
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('link', { name: /^Open it in a new tab/ }).waitFor()
  await expect.poll(() => teacher.page.frames().map((frame) => new URL(frame.url()).pathname)).toContain('/up')
  await look(teacher, `link-inside-${window}`)

  await start('file', `Tide table, ${window}`)
  await choose(teacher, 'File', { name: 'tides.pdf', mimeType: 'application/pdf', buffer: await teacher.page.pdf() })
  await teacher.page.getByRole('button', { name: 'Remove tides.pdf' }).waitFor()
  await press(teacher, 'Save and display')
  await teacher.page.getByTitle(`Tide table, ${window}`).waitFor()
  // The viewer is a part of Chrome. It does not start when a header of the file forbids it.
  await expect.poll(() => teacher.page.frames().some((frame) => frame.url().startsWith('chrome-extension:')), { timeout: 20_000 }).toBe(true)
  await look(teacher, `pdf-${window}`)

  await start('file', `Waves, ${window}`)
  await choose(teacher, 'File', silence())
  await teacher.page.getByRole('button', { name: 'Remove silence.wav' }).waitFor()
  await press(teacher, 'Save and display')
  const player = teacher.page.locator('audio')
  await player.waitFor()
  await expect.poll(() => player.evaluate((sound: HTMLAudioElement) => sound.duration)).toBe(1)
  await look(teacher, `sound-${window}`)
})

test.each(both)('several answers side by side, and names in the results: %s', long, async (window, size) => {
  const activity_id = await idOf('choice')
  await program.db
    .updateTable('choices')
    .set({ layout: 'horizontal', multiple: true, allow_update: true, limit_answers: false, publish: 'always', show_names: true, show_unanswered: true })
    .where('activity_id', '=', activity_id)
    .execute()
  const student = await program.open('student1', size)
  await student.go(`/activities/${activity_id}`)
  const boxes = student.page.getByRole('group', { name: 'Pick one or more' }).getByRole('checkbox')
  for (const at of [0, 1]) await boxes.nth(at).check()
  await press(student, 'Save my choice')
  await student.page.getByText('Your choice has been saved.', { exact: true }).waitFor()
  await expect
    .poll(() =>
      student.page
        .getByRole('region', { name: 'Results' })
        .getByRole('row', { name: /Amara Osei/ })
        .count(),
    )
    .toBe(2)
  await student.page.getByRole('row', { name: /^Not answered yet/ }).waitFor()
  await look(student, `choice-several-${window}`)
})

test('the other resources fit a small window', { timeout: 300_000 }, async () => {
  const teacher = await program.open('teacher', { width: 320 })
  const [folder, book, choice, file] = [await idOf('folder'), await idOf('book'), await idOf('choice'), await idOf('file')]
  const pages = [
    `/activities/${file}`,
    `/activities/${file}/edit`,
    `/activities/${folder}`,
    `/activities/${folder}/files`,
    `/activities/${folder}/edit`,
    `/activities/${book}`,
    `/activities/${book}/chapters/create`,
    `/activities/${book}/print`,
    `/activities/${choice}`,
    `/activities/${choice}/edit`,
    `/activities/${choice}/choice-responses`,
  ]
  for (const path of pages) {
    await teacher.go(path)
    await teacher.page.getByRole('heading', { level: 1 }).first().waitFor()
    await look(teacher, `small${path.replaceAll('/', '-')}`)
  }
})
