import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let tool: Server
/** Where the tool of the test stands. Not localhost, because a tool cannot be a page of the site itself. */
let site: string
let course: number
beforeAll(async () => {
  tool = createServer(answer)
  await new Promise<void>((resolve) => tool.listen(0, '127.0.0.1', resolve))
  site = `http://127.0.0.1:${(tool.address() as AddressInfo).port}`
  program = await startProgram()
  course = (await program.db.selectFrom('activities').select('course_id').where('type', '=', 'page').orderBy('id').executeTakeFirstOrThrow()).course_id
}, 180_000)
afterAll(async () => {
  await program?.stop()
  tool?.closeAllConnections()
  tool?.close()
})

/** A tool that says who came in, for both versions of LTI. */
const answer: Parameters<typeof createServer>[1] = async (request, response) => {
  let body = ''
  for await (const part of request) body += part
  const sent = new URLSearchParams(body)
  const ask = (name: string) => sent.get(name) ?? ''
  if (request.url === '/login') {
    const question = { scope: 'openid', response_type: 'id_token', response_mode: 'form_post', nonce: '1', redirect_uri: `${site}/back`, client_id: ask('client_id') }
    const query = new URLSearchParams({ ...question, login_hint: ask('login_hint') })
    return response.writeHead(302, { location: `${ask('iss')}/lti/auth?${query}` }).end()
  }
  const claims = request.url === '/back' ? JSON.parse(Buffer.from(ask('id_token').split('.')[1] ?? '', 'base64url').toString()) : { name: sent.get('lis_person_name_full') }
  const page = `<!doctype html><html lang="en"><title>Tool</title><body style="font: 16px sans-serif; padding: 1rem"><h1>Star map</h1><p>Welcome, ${claims.name ?? 'someone'}</p>`
  response.writeHead(200, { 'content-type': 'text/html' }).end(page)
}

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/lti.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const press = ({ page }: Visit, name: string) => page.getByRole('button', { name, exact: true }).click()
const type = ({ page }: Visit, label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name }).waitFor()
const text = ({ page }: Visit, words: string) => page.getByText(words, { exact: true }).first().waitFor()
const look = async (visit: Visit, name: string) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, []])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a teacher adds a tool and an activity, and a student opens it: %s', long, async (window, size) => {
  const name = `Star map, ${window}`
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${course}/lti-tools`)
  await title(teacher, 'External tools')
  if (window === 'phone') await text(teacher, 'No tools yet')
  // As in Noodle 1, this page has no row of course tabs.
  expect(await teacher.page.getByRole('navigation', { name: 'Course', exact: true }).count()).toBe(0)
  await look(teacher, `tools-${window}`)

  await press(teacher, 'Add tool')
  await type(teacher, 'Name', name)
  await look(teacher, `new-tool-${window}`)
  await teacher.page.getByLabel('LTI version').selectOption('1.1')
  await type(teacher, 'Tool address', 'star map')
  await press(teacher, 'Save tool')
  // Each mistake stands at its field, and the first one has the focus.
  await text(teacher, 'Enter an address that starts with http:// or https://.')
  await text(teacher, 'Enter the key that the tool gives you.')
  await expect.poll(() => teacher.page.getByLabel('Tool address').evaluate((field) => field === document.activeElement)).toBe(true)
  await look(teacher, `wrong-tool-${window}`)
  await type(teacher, 'Tool address', `${site}/start`)
  await type(teacher, 'Key', 'noodle')
  await type(teacher, 'Secret', 'a secret of the test')
  await type(teacher, 'Description', 'The sky of tonight, for every place on Earth.')
  await teacher.page.getByLabel('The tool can send grades back').check()
  await press(teacher, 'Save tool')
  await text(teacher, 'Tool saved.')
  await text(teacher, 'Used by 0 activities')

  // The secret stays on the server.
  await press(teacher, `Edit ${name}`)
  await text(teacher, 'A secret is saved. Leave this blank to keep it.')
  expect(await teacher.page.getByLabel('Secret', { exact: true }).inputValue()).toBe('')
  await press(teacher, 'Cancel')
  await look(teacher, `one-tool-${window}`)

  const { section_id } = await program.db.selectFrom('activities').select('section_id').where('course_id', '=', course).where('type', '=', 'page').executeTakeFirstOrThrow()
  await teacher.go(`/courses/${course}/sections/${section_id}/activities/create/lti`)
  await type(teacher, 'Name', name)
  expect(await teacher.page.getByText('Maximum grade').count()).toBe(0)
  await teacher.page.getByLabel('External tool', { exact: true }).selectOption({ label: name })
  await teacher.page.getByText('Grade', { exact: true }).click()
  await type(teacher, 'Maximum grade', '20')
  await look(teacher, `settings-${window}`)
  await press(teacher, 'Save and display')
  await title(teacher, name)
  const inside = teacher.page.frameLocator('iframe')
  await inside.getByText('Welcome, someone').waitFor()
  await look(teacher, `activity-${window}`)

  const student = await program.open('student1', size)
  await student.go(new URL(teacher.page.url()).pathname)
  await student.page.frameLocator('iframe').getByText('Welcome, someone').waitFor()
  await text(student, `This opens ${name} on another site. It does not receive your name or e-mail address.`)
  const tab = student.page.waitForEvent('popup')
  await student.page.getByRole('link', { name: 'Open in a new tab' }).click()
  await (await tab).getByText('Welcome, someone').waitFor()
  await look(student, `student-${window}`)

  // Deleting asks first, with what it breaks. The activity then says so, and leads to another choice.
  await teacher.go(`/courses/${course}/lti-tools`)
  await press(teacher, `Delete ${name}`)
  await text(teacher, 'Delete this tool? 1 activity will stop working.')
  await look(teacher, `delete-${window}`)
  await teacher.page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await text(teacher, 'Tool deleted.')
  await expect.poll(() => teacher.page.getByRole('heading', { name }).count()).toBe(0)
  await teacher.go(new URL(student.page.url()).pathname)
  await teacher.page.getByText('This tool is not available in this course. Choose another tool').waitFor()
  await look(teacher, `gone-${window}`)
  await teacher.page.getByRole('link', { name: 'Choose another tool' }).click()
  await title(teacher, `Edit ${name}`)
  await student.go(new URL(student.page.url()).pathname)
  await text(student, 'This tool is not available in this course.')
  expect(await student.page.getByRole('link', { name: 'Choose another tool' }).count()).toBe(0)
})

test.each(both)('an administrator adds a tool for every course, which gets the name: %s', long, async (window, size) => {
  const name = `Telescope, ${window}`
  const admin = await program.open('admin', size)
  await admin.go('/admin?tab=plugins')
  await admin.page.getByRole('link', { name: 'External tools' }).click()
  await title(admin, 'External tools')
  await press(admin, 'Add tool')
  await type(admin, 'Name', name)
  await type(admin, 'Tool address', `${site}/start`)
  await type(admin, 'Login address', `${site}/login`)
  await type(admin, 'Redirect addresses', `${site}/back`)
  await admin.page.getByLabel('Open the tool').selectOption('window')
  await admin.page.getByLabel('The name of the person').check()
  await admin.page.getByLabel('The tool can send grades back').check()
  await admin.page.getByLabel('Public key of the tool').waitFor()
  await look(admin, `site-tool-${window}`)
  await press(admin, 'Save tool')
  await text(admin, 'Paste the public key of the tool. It checks the grades.')
  await admin.page.getByLabel('The tool can send grades back').uncheck()
  await press(admin, 'Save tool')
  await text(admin, 'Tool saved.')
  const card = admin.page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  await card.getByText('Details to give to the tool').click()
  await card.getByText(`${program.url}/lti/auth`).waitFor()
  await look(admin, `site-tools-${window}`)

  // An activity with it, in a course of its own tools and those of the site.
  const { id: lti_tool_id } = await program.db.selectFrom('lti_tools').select('id').where('name', '=', name).executeTakeFirstOrThrow()
  const page = await program.db.selectFrom('activities').selectAll().where('course_id', '=', course).where('type', '=', 'page').orderBy('id').executeTakeFirstOrThrow()
  const { id: _, availability: __, ...copy } = page
  const { id } = await program.db
    .insertInto('activities')
    .values({ ...copy, availability: null, type: 'lti', title: name })
    .returning('id')
    .executeTakeFirstOrThrow()
  await program.db.insertInto('lti_activities').values({ activity_id: id, lti_tool_id }).execute()

  const student = await program.open('student1', size)
  await student.go(`/activities/${id}`)
  await text(student, `This opens ${name} on another site. It receives your name.`)
  await look(student, `window-${window}`)
  const tab = student.page.waitForEvent('popup')
  await student.page.getByRole('link', { name: `Open ${name} (opens in a new tab)` }).click()
  const { name: person } = await program.db.selectFrom('users').select('name').where('email', '=', 'student1@noodle.test').executeTakeFirstOrThrow()
  await (await tab).getByText(`Welcome, ${person}`).waitFor()
  expect(new URL((await tab).url()).origin).toBe(site)

  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${course}/lti-tools`)
  await teacher.page.getByRole('heading', { name: 'Tools for every course' }).waitFor()
  await teacher.page.getByRole('main').getByRole('listitem').filter({ hasText: name }).waitFor()
  await look(teacher, `shared-${window}`)
})

test('the pages fit a small window, and a course that is not there says so', long, async () => {
  const teacher = await program.open('teacher', { width: 320 })
  await teacher.go(`/courses/${course}/lti-tools`)
  await press(teacher, 'Add tool')
  await type(teacher, 'Name', 'n'.repeat(200))
  await look(teacher, 'small-tool')
  await teacher.go('/courses/none/lti-tools')
  await title(teacher, 'Page not found')
})
