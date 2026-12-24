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
  await teacher.go(`/courses/${course}`)
  await teacher.page.getByRole('switch', { name: 'Edit mode' }).click()
  await press(teacher, /^Activity or resource/)
  await teacher.page.getByRole('menuitem', { name: 'Page', exact: true }).click()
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

  await press(teacher, /^Activity or resource/)
  await teacher.page.getByRole('menuitem', { name: 'URL', exact: true }).click()
  await type(teacher, 'Name', `Tide tables, ${window}`)
  await type(teacher, 'External URL', `${program.url}/up`)
  await press(teacher, 'Save and display')
  await teacher.page.getByRole('link', { name: `Open ${program.url}/up` }).waitFor()
  await look(teacher, `link-${window}`)

  const student = await program.open('student1', size)
  await student.go(`/courses/${course}`)
  const row = student.page.getByRole('listitem').filter({ hasText: name })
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
  await student.page.getByRole('link', { name: `Tide tables, ${window}` }).click()
  expect(new URL((await tab).url()).pathname).toBe('/up')
})

test('a page fits a small window', long, async () => {
  const teacher = await program.open('teacher', { width: 320 })
  const { id } = await program.db.selectFrom('activities').select('id').where('type', '=', 'page').orderBy('id').executeTakeFirstOrThrow()
  for (const path of [`/courses/${course}`, `/activities/${id}`, `/activities/${id}/edit`]) {
    await teacher.go(path)
    await look(teacher, `small${path.replaceAll('/', '-')}`)
  }
})
