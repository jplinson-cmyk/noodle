import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
const ids = {} as Record<Who, number>
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/people.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  for (const { id, email } of await program.db.selectFrom('users').select(['id', 'email']).where('email', 'like', '%@noodle.test').execute()) {
    ids[email.split('@')[0] as Who] = id
  }
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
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
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

/** A course of its own with twenty-six people, so that nothing here changes what another test sees. */
async function classOf(name: string) {
  const course = await make.course({ title: `Reef ecology ${name}`, code: `REEF ${name}`, starts_at: new Date() })
  const enrol = (user_id: number, given: object = {}) => make.enrolment({ course_id: course.id, user_id, ...given })
  await enrol(ids.teacher, { role: 'teacher', last_accessed_at: new Date(Date.now() - 3 * 3_600_000) })
  await enrol(ids.assistant, { role: 'assistant' })
  await enrol(ids.student1, { last_accessed_at: new Date(Date.now() - 3 * 86_400_000) })
  await enrol(ids.student2, { status: 'suspended' })
  for (let i = 0; i < 22; i++) await enrol((await make.user({ name: `Pupil ${String.fromCharCode(65 + i)}` })).id)
  const group = await make.group({ course_id: course.id, name: 'Red reef' })
  await make.groupMember({ group_id: group.id, user_id: ids.student1 })
  const { name: one } = await program.db.selectFrom('users').select('name').where('id', '=', ids.student1).executeTakeFirstOrThrow()
  return { course, one, enrolment: (user: number) => program.db.selectFrom('enrolments').selectAll().where('course_id', '=', course.id).where('user_id', '=', user) }
}

test.each(both)('the people of a course: %s', long, async (name, window) => {
  const { course, one, enrolment } = await classOf(`P ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course.id}/participants`)
  await says(visit, '26 participants found')
  await look(visit, `participants-${name}`)

  // Filters stay in the address, and each can be taken away again.
  await button(visit, 'Filters').click()
  await page.getByLabel('Status').selectOption('Suspended')
  await says(visit, '1 participant found')
  await at(visit, /status=suspended/)
  await look(visit, `participants-filters-${name}`)
  await button(visit, 'Remove the filter Suspended').click()
  await says(visit, '26 participants found')
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(one)
  await says(visit, '1 participant found')

  await button(visit, `Change the role of ${one}`).click()
  await page.getByLabel(`Role of ${one}`).selectOption('Assistant')
  await says(visit, 'Role changed.')
  await button(visit, `Change the groups of ${one}`).click()
  await dialog(visit).getByLabel('Red reef').uncheck()
  await inDialog(visit, 'Save changes')
  await says(visit, 'Groups saved.')
  await button(visit, `Enrolment details of ${one}`).click()
  await dialog(visit).getByLabel('Enrolment ends').fill('2036-01-05T10:00')
  await look(visit, `enrolment-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Enrolment saved.')
  expect(await enrolment(ids.student1).executeTakeFirst()).toMatchObject({ role: 'assistant', ends_at: expect.any(Date) })
  await button(visit, `Enrolment details of ${one}`).click()
  await inDialog(visit, 'Unenrol')
  await agree(visit, 'Unenrol')
  await says(visit, `${one} was removed. Their work and marks are kept.`)
  await says(visit, 'Nobody to show')
  await look(visit, `participants-empty-${name}`)
  await button(visit, 'Clear filters').first().click()
  await says(visit, '25 participants found')
})

test.each(both)('what is done with the ticked people: %s', long, async (name, window) => {
  const { course, enrolment } = await classOf(`T ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course.id}/participants?search=pupil`)
  const choose = (what: string) => page.getByLabel('With selected users...').selectOption(what)
  await page.getByLabel('Select Pupil A').check()
  await page.getByLabel('Select Pupil B').check()
  await says(visit, '2 selected')
  await look(visit, `ticked-${name}`)
  // Somebody who is removed on their own is not ticked any more.
  await button(visit, 'Enrolment details of Pupil B').click()
  await inDialog(visit, 'Unenrol')
  await agree(visit, 'Unenrol')
  await says(visit, '1 selected')
  await program.db.updateTable('enrolments').set({ ended_at: null }).where('course_id', '=', course.id).execute()
  await visit.go(`/courses/${course.id}/participants?search=pupil`)
  await page.getByLabel('Select Pupil A').check()
  await page.getByLabel('Select Pupil B').check()

  await choose('Send a message')
  await inDialog(visit, 'Send')
  await says(visit, 'Write a message.')
  await dialog(visit).getByLabel('Message').fill('Bring a snorkel')
  await look(visit, `message-${name}`)
  await inDialog(visit, 'Send')
  await says(visit, 'Message sent to 2 people.')

  await page.getByLabel('Select everyone on this page').check()
  await says(visit, '20 selected')
  await button(visit, 'Select all 22 participants').click()
  await says(visit, '22 selected')
  const [file] = await Promise.all([page.waitForEvent('download'), choose('Comma separated values (.csv)')])
  expect(file.suggestedFilename()).toContain('participants.csv')
  expect(
    readFileSync(await file.path(), 'utf8')
      .trim()
      .split('\n'),
  ).toHaveLength(23)

  await choose('Edit selected enrolments')
  await inDialog(visit, 'Save changes')
  await says(visit, 'Choose at least one thing to change.')
  await dialog(visit).getByLabel('Status').selectOption('Suspended')
  await dialog(visit).getByLabel('Change when the enrolments end').check()
  await dialog(visit).getByLabel('Enrolment ends').fill('2036-01-05T10:00')
  await look(visit, `edit-many-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Enrolments saved: 22.')
  // While the next list is on its way, the rows of the one before cannot be ticked for it.
  let send = () => {}
  const held = new Promise<void>((resolve) => {
    send = resolve
  })
  await page.route(/people\.participants/, async (route) => {
    await held
    await route.continue()
  })
  await button(visit, 'Show all 22').click()
  const everyone = page.getByLabel('Select everyone on this page')
  await expect.poll(() => everyone.isDisabled()).toBe(true)
  expect(await page.getByLabel('Select Pupil A').isDisabled()).toBe(true)
  send()
  await everyone.check()
  await choose('Delete selected enrolments')
  await says(visit, 'Unenrol 22 people?')
  await look(visit, `remove-many-${name}`)
  await agree(visit, 'Unenrol')
  await says(visit, 'People removed: 22. Their work and marks are kept.')
  expect((await enrolment(ids.student1).executeTakeFirst())?.ended_at).toBeNull()
})

test.each(both)('enrolling people: %s', long, async (name, window) => {
  const { course, enrolment } = await classOf(`E ${name}`)
  const visit = await program.open('teacher', window)
  await visit.go(`/courses/${course.id}/participants`)
  const { name: third } = await program.db.selectFrom('users').select('name').where('id', '=', ids.student3).executeTakeFirstOrThrow()
  await button(visit, 'Enrol users').first().click()
  await inDialog(visit, 'Enrol users')
  await says(visit, 'Choose at least one person.')
  const search = dialog(visit).getByRole('searchbox', { name: 'Select users' })
  await search.fill('nobody-with-this-name')
  await says(visit, /^No account matches/)
  await search.fill(third)
  await dialog(visit).getByRole('button', { name: third }).click()
  await dialog(visit).getByText('Show more...').filter({ visible: true }).click()
  await dialog(visit).getByLabel('Enrolment duration').filter({ visible: true }).fill('2')
  await dialog(visit).getByLabel('Unit').filter({ visible: true }).selectOption('Weeks')
  await look(visit, `enrol-${name}`)
  await inDialog(visit, 'Enrol users')
  await says(visit, '1 person enrolled.')
  expect(await enrolment(ids.student3).executeTakeFirst()).toMatchObject({ method: 'manual', role: 'student', ends_at: expect.any(Date) })

  await button(visit, 'Enrol users').first().click()
  await inDialog(visit, 'By email')
  await dialog(visit).getByLabel('Email addresses').fill('student4@noodle.test student3@noodle.test nobody@noodle.test')
  // A look at the other way of choosing loses nothing.
  await inDialog(visit, 'Select users')
  await inDialog(visit, 'By email')
  expect(await dialog(visit).getByLabel('Email addresses').inputValue()).toContain('nobody@noodle.test')
  await inDialog(visit, 'Enrol users')
  await says(visit, 'Already in this course (1)')
  expect(await dialog(visit).getByLabel('Email addresses').inputValue()).toBe('nobody@noodle.test')
  await look(visit, `enrol-email-${name}`)
  expect(await enrolment(ids.student4).executeTakeFirst()).toBeDefined()
})

test.each(both)('the ways into a course: %s', long, async (name, window) => {
  const { course } = await classOf(`M ${name}`)
  const cohort = await make.cohort({ name: `Year 9 ${name}`, visible: true })
  await make.cohortMember({ cohort_id: cohort.id, user_id: ids.student5 })
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course.id}/enrolment-methods`)
  await says(visit, /^Teachers are in this course this way/)
  await button(visit, 'Switch Guest access on').click()
  await says(visit, 'Method switched on.')
  await button(visit, 'Move Guest access up').click()
  await says(visit, 'Guest access moved.')

  await button(visit, /^Settings of Self enrolment/).click()
  await dialog(visit).getByLabel('Allow new enrolments').check()
  // People who join have to be able to come in, too.
  expect(await dialog(visit).getByLabel('Enable existing enrolments').isChecked()).toBe(true)
  await dialog(visit).getByLabel('Enrolment key', { exact: true }).fill('')
  await inDialog(visit, 'Save changes')
  await says(visit, 'Give a key, or choose that people may join without one.')
  await dialog(visit).getByLabel('Enrolment key', { exact: true }).fill('coral-reef')
  await look(visit, `self-${name}`)
  await inDialog(visit, 'Save changes')
  await says(visit, 'Enrolment method saved.')

  await button(visit, 'Add cohort sync').click()
  await inDialog(visit, 'Save changes')
  await says(visit, 'Choose a cohort.')
  await dialog(visit).getByLabel('Cohort').selectOption(cohort.name)
  await look(visit, `cohort-${name}`)
  await inDialog(visit, 'Save changes')
  await button(visit, 'Delete Cohort sync').waitFor()
  await look(visit, `methods-${name}`)
  await button(visit, 'Settings of Guest access').click()
  await dialog(visit).getByLabel('Password', { exact: true }).fill('visitors')
  await look(visit, `guest-${name}`)
  await page.keyboard.press('Escape')
  await button(visit, 'Delete Cohort sync').click()
  await agree(visit, 'Delete')
  await says(visit, /^Method deleted/)
})

test.each(both)('trying out a role: %s', long, async (name, window) => {
  const { course, enrolment } = await classOf(`R ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course.id}`)
  // The list of people shows this as the last access to the course.
  await expect.poll(async () => Date.now() - ((await enrolment(ids.teacher).executeTakeFirst())?.last_accessed_at?.getTime() ?? 0)).toBeLessThan(60_000)
  await button(visit, /menu/i).last().click()
  await page.getByRole('menuitem', { name: 'Switch role to...' }).click()
  await at(visit, /switch-role$/)
  await button(visit, 'Switch to Student').waitFor()
  await look(visit, `roles-${name}`)
  await button(visit, 'Switch to Student').click()
  await at(visit, /^\/courses\/\d+$/)
  await says(visit, 'Viewing as Student.')
  await look(visit, `strip-${name}`)
  await visit.go(`/courses/${course.id}/switch-role`)
  await says(visit, 'You see this course as: Student.')
  await button(visit, 'Return to my normal role').first().click()
  await at(visit, /^\/courses\/\d+$/)
  await page.getByText('Viewing as Student.').waitFor({ state: 'detached' })
})

test.each(both)('profiles, posts and reports: %s', long, async (name, window) => {
  const { course, one } = await classOf(`U ${name}`)
  await program.db
    .updateTable('users')
    .set({ description: 'I like **kelp**.', city: 'Utrecht', country: 'NL', interests: '["Diving","Maps"]' })
    .where('id', '=', ids.student1)
    .execute()
  const forum = await make.forum({ course_id: course.id, title: 'Sea talk' })
  const discussion = await make.discussion({ activity_id: forum.id, user_id: ids.student1, title: 'Kelp forests' })
  await make.post({ discussion_id: discussion.id, user_id: ids.student1, body: 'They grow **fast**.' })
  const badge = await make.badge({ name: 'Diver', course_id: course.id, status: 'active' })
  await make.badgeAward({ badge_id: badge.id, user_id: ids.student1, is_public: true })

  const teacher = await program.open('teacher', window)
  await teacher.go(`/courses/${course.id}/participants`)
  await teacher.page.getByRole('link', { name: one, exact: true }).click()
  await says(teacher, 'Utrecht')
  await says(teacher, 'Login activity')
  await look(teacher, `profile-${name}`)
  await teacher.page.getByRole('link', { name: 'Forum posts' }).click()
  await teacher.page.getByRole('link', { name: 'Kelp forests' }).waitFor()
  await look(teacher, `posts-${name}`)
  await teacher.go('/user/reports')
  await teacher.page.getByRole('link', { name: course.title }).waitFor()
  await look(teacher, `reports-${name}`)

  const student = await program.open('student1', window)
  await student.go('/user')
  await says(student, 'Privacy and policies')
  await look(student, `own-profile-${name}`)
  await student.go(`/courses/${course.id}/participants`)
  await says(student, '25 participants found')
  expect(await student.page.getByText('@noodle.test').count()).toBe(0)
  await look(student, `classmates-${name}`)
})

test('a guest is told so, and old addresses still lead somewhere', long, async () => {
  const { course } = await classOf('G')
  await program.db.insertInto('settings').values({ key: 'allow_guest_access', value: 'true' }).execute()
  await make.enrolmentMethod({ course_id: course.id, type: 'guest', enabled: true })
  const visit = await program.open('student5')
  await visit.go(`/courses/${course.id}`)
  await says(visit, 'You are reading this course as a guest.')
  await look(visit, 'guest-strip')
  await visit.go(`/user/${ids.student5}/edit`)
  await at(visit, /^\/settings\/profile/)
})
