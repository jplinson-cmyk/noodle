import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { hash } from 'bcryptjs'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { assemble, zipOf } from '../../dev/addons.ts'
import { root } from '../../server/config.ts'
import { openPackage } from '../../server/modules/addons/package.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

/** A site with its own folder for add-ons, and the packages of extras/ as dev/addons.ts makes them. The tests follow one another. */

const temp = mkdtempSync(path.join(tmpdir(), 'noodle-addons-'))
const addons = path.join(temp, 'addons')
const password = 'Correct-horse-9'
const zips = { checklist: path.join(temp, 'plugin-checklist.zip'), lantern: path.join(temp, 'theme-lantern.zip') }

let program: Program
let admin: Visit
beforeAll(async () => {
  await assemble(path.join(root, 'extras/plugins/checklist'), path.join(temp, 'work/checklist'))
  await assemble(path.join(root, 'extras/themes/lantern'), path.join(temp, 'work/lantern'))
  for (const id of ['checklist', 'lantern'] as const) writeFileSync(zips[id], zipOf(await openPackage(path.join(temp, 'work', id))))
  Object.assign(process.env, { ADDONS: 'true', ADDONS_FOLDER: addons })
  program = await startProgram()
  await program.db
    .updateTable('users')
    .set({ password: await hash(password, 4) })
    .where('email', '=', 'admin@noodle.test')
    .execute()
  admin = await program.open('admin')
}, 300_000)
afterAll(async () => {
  await program?.stop()
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
})

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/addons.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 240_000 }
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const phone: Look = { width: 390, height: 800, dark: true }
/** The same page for the same person on a dark phone. */
const lookOnPhone = async (who: Parameters<Program['open']>[0], address: string, name: string) => {
  const visit = await program.open(who, phone)
  await visit.go(address)
  await look(visit, `${name}-phone`)
  await visit.page.context().close()
}
const button = ({ page }: Visit, name: string) => page.getByRole('button', { name, exact: true }).first()
const link = ({ page }: Visit, name: string) => page.getByRole('link', { name, exact: true }).first()
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name }).waitFor()

async function install(file: string) {
  await admin.go('/admin/addons')
  await admin.page.getByLabel('Zip file').setInputFiles(file)
  await admin.page.getByLabel('Your password').fill(password)
  await button(admin, 'Install').click()
}
/** While the program is away its questions fail, and that is all right. */
async function again(message: string) {
  await title(admin, 'Noodle starts again')
  if (shots) await admin.shot(`${shots}/again.png`)
  await admin.page.getByText(message).waitFor({ timeout: 90_000 })
  await admin.page.waitForLoadState('networkidle')
  await admin.problems()
}
if (shots)
  beforeEach(({ onTestFailed }) => {
    onTestFailed(async () => admin.shot(`${shots}/failed.png`))
  })
const typePassword = () => admin.page.getByLabel('Your password').fill(password)

let list = ''

test('a plugin is installed from its zip, and Noodle starts again by itself', long, async () => {
  await admin.go('/admin/addons')
  await admin.page.getByText('No plugin is installed.').waitFor()
  await look(admin, 'empty')
  await lookOnPhone('admin', '/admin/addons', 'empty')

  await install(zips.checklist)
  await again('Checklist is installed and on.')
  await look(admin, 'installed')
})

test('a teacher makes a checklist and a student ticks it', long, async () => {
  const teacher = await program.open('teacher')
  const { page } = teacher
  const { id } = await program.db.selectFrom('sections').select('id').where('course_id', '=', 1).where('deleted_at', 'is', null).orderBy('id').limit(1).executeTakeFirstOrThrow()
  await teacher.go(`/courses/1/sections/${id}/activities/create/checklist`)
  await page
    .getByLabel(/^(Title|Name)/)
    .first()
    .fill('Before the field trip')
  const row = (number: number) => page.getByRole('group', { name: `Item ${number}`, exact: true })
  const write = async (number: number, text: string, kind?: string) => {
    await row(number).getByLabel('Text').fill(text)
    if (kind) await row(number).getByLabel('Kind').selectOption({ label: kind })
  }
  await write(1, 'At home', 'Heading')
  await write(2, 'Pack your boots')
  await write(3, 'Hand in the form')
  await write(4, 'Bring a cake', 'May do, optional')
  await button(teacher, 'Move item 4 up').click()
  expect(await row(3).getByLabel('Text').inputValue()).toBe('Bring a cake')
  await button(teacher, 'Take out item 5').click()
  await button(teacher, 'Add 3 more items').click()
  expect(await page.getByRole('group', { name: /^Item \d+$/ }).count()).toBe(7)
  await page.getByLabel('Who ticks the items').selectOption({ label: 'Both, each their own tick, and the one of the teacher counts' })
  await look(teacher, 'form')
  await page.getByRole('radio', { name: 'Tick everything you must do' }).check()
  await button(teacher, 'Save and display').click()
  await page.waitForURL(/\/activities\/\d+$/)
  await title(teacher, 'Before the field trip')
  await page.getByText('Pack your boots').waitFor()
  list = new URL(page.url()).pathname
  await look(teacher, 'list-teacher')
  await lookOnPhone('teacher', `${list}/edit`, 'form')

  const student = await program.open('student1')
  await student.go(list)
  await student.page.getByText('0 of 2 done').waitFor()
  await student.page.getByRole('checkbox', { name: 'Pack your boots' }).check()
  await student.page.getByText('Your teacher has not ticked it yet').waitFor()
  await look(student, 'list')
  await lookOnPhone('student1', list, 'list')

  const students = `/addons/checklist${list}/overview`
  await teacher.go(list)
  await link(teacher, 'Students').click()
  await page.waitForURL(students)
  await page.getByText('Ticked by the student: 1 of 2').waitFor()
  await look(teacher, 'overview')
  await lookOnPhone('teacher', students, 'overview')
  const { name } = await program.db.selectFrom('users').select('name').where('email', '=', 'student1@noodle.test').executeTakeFirstOrThrow()
  await link(teacher, name).click()
  for (const text of ['Pack your boots', 'Hand in the form']) await page.getByRole('checkbox', { name: text }).check()
  await page.getByText('2 of 2 done').waitFor()
  await look(teacher, 'student')
  await lookOnPhone('teacher', new URL(page.url()).pathname, 'student')

  await teacher.go(students)
  await button(teacher, 'Download').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Comma separated values (.csv)' }).click()])
  expect(readFileSync(await download.path(), 'utf8')).toContain(name)

  await student.go(list)
  await student.page.getByText('You have done everything on this list that you must do.').waitFor()
  await look(student, 'done')
})

test('without its plugin the rest of the site works, and the list comes back', long, async () => {
  await admin.go('/admin/addons')
  await link(admin, 'Turn off Checklist').click()
  await admin.page.getByText('1 activity in a course cannot be opened without this plugin.').waitFor()
  await look(admin, 'off')
  await typePassword()
  await button(admin, 'Turn off').click()
  await again('Checklist is off.')
  await look(admin, 'is-off')

  const student = await program.open('student1')
  await student.go('/courses/1')
  await look(student, 'course-without')
  await student.go(list)
  if (shots) await student.shot(`${shots}/list-without.png`)
  await student.problems()

  await link(admin, 'Turn on Checklist').click()
  await typePassword()
  await button(admin, 'Turn on').click()
  await again('Checklist is on.')
  await student.go(list)
  await student.page.getByText('2 of 2 done').waitFor()
})

test('a theme changes the look of every page, light and dark', long, async () => {
  const paper = ({ page }: Visit) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const [before, visitor] = [await paper(admin), await program.open(null)]
  await install(zips.lantern)
  await admin.page.getByText('Lantern').first().waitFor()
  await admin.go('/admin/addons?kind=theme')
  await link(admin, 'Use the theme Lantern').click()
  await look(admin, 'theme')
  await typePassword()
  await button(admin, 'Use this theme').click()
  await admin.page.getByText('In use').waitFor()
  await admin.go('/admin/addons?kind=theme')
  expect(await paper(admin)).not.toBe(before)
  await look(admin, 'with-theme')
  await visitor.go('/login')
  await look(visitor, 'login-with-theme')
  await lookOnPhone('student1', '/courses/1', 'course-with-theme')

  await link(admin, 'Stop using the theme Lantern').click()
  await typePassword()
  await button(admin, 'Stop using').click()
  await admin.page.getByText('Not in use').waitFor()
  await admin.go('/admin/addons')
  expect(await paper(admin)).toBe(before)
})

test('a plugin that breaks is switched off, and the page says why', long, async () => {
  mkdirSync(path.join(addons, 'broken/server'), { recursive: true })
  const about = { id: 'broken', name: 'Broken', kind: 'plugin', version: '1.0.0', needs: '1.0.0', description: 'Breaks.', author: 'Noodle', licence: 'MIT' }
  writeFileSync(path.join(addons, 'broken/noodle.json'), JSON.stringify(about))
  writeFileSync(path.join(addons, 'broken/server/module.ts'), "throw new Error('Out of paper')")
  const state = path.join(addons, 'state.json')
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), broken: { on: true, version: '1.0.0', failed: null } }))

  await expect.poll(() => JSON.parse(readFileSync(state, 'utf8')).broken, { timeout: 90_000 }).toEqual({ on: false, version: '1.0.0', failed: 'Out of paper' })
  await expect
    .poll(
      () =>
        fetch(program.url).then(
          ({ ok }) => ok,
          () => false,
        ),
      { timeout: 90_000 },
    )
    .toBe(true)
  await admin.go('/admin/addons')
  await admin.page.getByText('Out of paper').waitFor()
  await admin.page.getByText('Checklist').first().waitFor()
  await look(admin, 'broken')
  await lookOnPhone('admin', '/admin/addons', 'broken')
})

test('removing it with its data asks for its name', long, async () => {
  await admin.go('/admin/addons')
  await link(admin, 'Remove Checklist').click()
  await admin.page.getByLabel('Yes, delete its data for good').check()
  await typePassword()
  await look(admin, 'remove')
  await lookOnPhone('admin', '/admin/addons?do=remove&addon=checklist', 'remove')
  await admin.page.getByLabel('Type checklist here').fill('checklist')
  await button(admin, 'Remove').click()
  await again('Checklist is removed.')
  const left = await program.db.selectFrom('activities').select('deleted_at').where('type', '=', 'checklist').executeTakeFirst()
  expect(left?.deleted_at).toBeInstanceOf(Date)
})
