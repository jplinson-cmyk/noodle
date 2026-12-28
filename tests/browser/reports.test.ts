import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Kind } from '../../server/core/audit.ts'
import { audit } from '../../server/core/audit.ts'
import { systemContext } from '../../server/core/context.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let course: number
let hash: string
const essay = 'Moon diary'
const email = (who: string) => `${who}@noodle.test`

beforeAll(async () => {
  program = await startProgram()
  const { db } = program
  course = (await db.selectFrom('courses').select('id').where('code', '=', 'AST-101').executeTakeFirstOrThrow()).id
  hash = (await db.selectFrom('badge_awards').select('hash').executeTakeFirstOrThrow()).hash

  // The demo data has no log. A few lines of every kind, some about work whose names are hidden.
  const people = await db.selectFrom('users').select(['id', 'email']).execute()
  const idOf = (who: string) => people.find((one) => one.email === email(who))?.id as number
  const activities = await db.selectFrom('activities').select(['id', 'title', 'type']).where('course_id', '=', course).where('type', 'not in', ['label', 'subsection']).execute()
  const work = await db
    .selectFrom('submissions')
    .innerJoin('activities', 'activities.id', 'submissions.activity_id')
    .select('submissions.id')
    .where('course_id', '=', course)
    .where('submissions.user_id', '=', idOf('student2'))
    .executeTakeFirstOrThrow()
  const write = (who: string | null, name: string, subject: [Kind, number] | null, data?: Record<string, unknown>) =>
    audit(systemContext(db), name, { subject, courseId: course, data, userId: who === null ? null : idOf(who) })
  for (const [i, activity] of activities.entries()) {
    for (const who of ['student1', 'student2', 'student3'].slice(0, 1 + (i % 3))) await write(who, 'activity.viewed', ['activity', activity.id])
  }
  await write('student2', 'submission.submitted', ['submission', work.id], { number: 1 })
  await write('teacher', 'group.members_added', null, { name: 'Night watch', people: [idOf('student1'), idOf('student4')] })
  await write('teacher', 'activity.updated', ['activity', activities[0]?.id as number], { title: 'How this course works', before: null, visible: true })
  await write(null, 'course.restored', ['course', course])
  await db
    .updateTable('assignments')
    .set({ blind: true })
    .where('activity_id', '=', (e) => e.selectFrom('submissions').select('activity_id').where('id', '=', work.id))
    .execute()
}, 180_000)
afterAll(() => program?.stop())

/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/reports.test.ts */
const shots = process.env.SHOTS
const long = { timeout: 120_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name }).first().click()
const title = ({ page }: Visit, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const says = ({ page }: Visit, text: string) => page.getByText(text).first().waitFor()
const agree = ({ page }: Visit) => page.getByRole('alertdialog').getByRole('button').last().click()
const look = async (visit: Visit, name: string, refused: string[] = []) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect([name, await visit.problems()]).toEqual([name, refused])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

test.each(both)('a teacher reads every report: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  const reports = `/courses/${course}/reports`
  await teacher.go(reports)
  await title(teacher, 'Reports')
  await look(teacher, `reports-${window}`)

  await teacher.page.getByRole('link', { name: 'Logs', exact: true }).click()
  await title(teacher, 'Logs')
  await says(teacher, 'Name hidden')
  await look(teacher, `logs-${window}`)
  await teacher.page.getByLabel('User', { exact: true }).selectOption('Ben Carter')
  await says(teacher, 'Work and marks of assignments that hide names')
  await teacher.page.getByLabel('Actions').selectOption('Delete')
  await says(teacher, 'Nothing in the log for this choice')
  await look(teacher, `logs-empty-${window}`)
  await teacher.page.getByLabel('Actions').selectOption('All actions')
  const file = teacher.page.waitForEvent('download')
  await teacher.page.getByLabel('Download table data as').selectOption('csv')
  expect((await file).suggestedFilename()).toBe('ast-101-logs.csv')

  await press(teacher, 'Go to another report')
  await look(teacher, `other-reports-${window}`)
  await teacher.page.getByRole('menuitem', { name: 'Live logs' }).click()
  await title(teacher, 'Live logs')
  await press(teacher, 'Pause live updates')
  await press(teacher, 'Resume live updates')
  await look(teacher, `live-logs-${window}`)

  await teacher.go(`${reports}/activity`)
  await title(teacher, 'Activity report')
  await says(teacher, '3 views by 3 people')
  await look(teacher, `activity-${window}`)

  await teacher.go(`${reports}/activity-completion`)
  await title(teacher, 'Activity completion')
  await look(teacher, `completion-${window}`)
  const box = teacher.page.getByRole('button', { name: `Ella Novak, How this course works: ` })
  const before = await box.getAttribute('aria-label')
  expect(before).toContain('Not done. Mark complete')
  await box.click()
  await expect.poll(() => box.getAttribute('aria-label')).toMatch(/Done on .* \(set by staff\)\. Mark incomplete/)
  await box.click()
  await expect.poll(() => box.getAttribute('aria-label')).toBe(before)
  await teacher.page.getByRole('group', { name: 'First name' }).getByRole('button', { name: 'Z', exact: true }).click()
  await says(teacher, 'No students found')
  await look(teacher, `completion-empty-${window}`)
})

test.each(both)('a teacher finds who did nothing and writes to them: %s', long, async (window, size) => {
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${course}/reports/participation`)
  await title(teacher, 'Course participation')
  await says(teacher, 'Choose an activity')
  await look(teacher, `participation-empty-${window}`)
  await teacher.page.getByLabel('Activity', { exact: true }).selectOption(essay)
  await says(teacher, '5 participants')
  await teacher.page.getByLabel('Show actions').selectOption('Post')
  await says(teacher, 'Yes (1)')
  await press(teacher, 'Select everyone with No')
  await says(teacher, '2 selected')
  await look(teacher, `participation-${window}`)
  await press(teacher, 'Send a message')
  await teacher.page.getByRole('dialog').getByLabel('Message').fill('Do you need help to start?')
  await look(teacher, `participation-message-${window}`)
  await teacher.page.getByRole('dialog').getByRole('button', { name: 'Send' }).click()
  await says(teacher, 'Message sent to 2 people.')
  await expect.poll(() => teacher.page.getByText('2 selected').count()).toBe(0)
  await look(teacher, `participation-sent-${window}`)
})

test.each(both)('a teacher makes a badge, and a student who gets it decides who sees it: %s', long, async (window, size) => {
  const name = `Comet spotter, ${window}`
  const teacher = await program.open('teacher', size)
  await teacher.go(`/courses/${course}/badges`)
  await title(teacher, 'Badges')
  await look(teacher, `badges-${window}`)
  await teacher.page.getByRole('link', { name: 'Add a new badge' }).click()
  await title(teacher, 'Add a new badge')
  await teacher.page.getByLabel('Name', { exact: true }).fill(name)
  await teacher.page.getByLabel('Description', { exact: true }).fill('Saw a comet and wrote down when.')
  await teacher.page.getByLabel('Tags', { exact: true }).fill('Comets, Patience')
  await press(teacher, 'Create badge')
  await says(teacher, 'Choose an image.')
  await look(teacher, `new-badge-${window}`, ['400: /api/reports.createBadge'])
  const picture = await teacher.page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D
    pen.fillStyle = '#1f6f8b'
    pen.arc(200, 200, 190, 0, 7)
    pen.fill()
    return canvas.toDataURL('image/png').split(',')[1] ?? ''
  })
  await teacher.page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'comet.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') })
  await teacher.page.getByText('comet.png').waitFor()
  await press(teacher, 'Create badge')
  await title(teacher, name)
  await says(teacher, 'Nobody can earn this badge now.')
  await look(teacher, `badge-${window}`)

  await press(teacher, 'Enable access')
  await agree(teacher)
  await says(teacher, 'People can now earn this badge.')
  await teacher.page.getByRole('searchbox', { name: 'Give this badge to a student' }).fill('ella')
  await teacher.page.getByRole('button', { name: /^Give badge ?: Ella Novak$/ }).click()
  await says(teacher, 'Badge given.')
  await says(teacher, 'Recipients (1)')
  await look(teacher, `badge-given-${window}`)

  const student = await program.open('student5', size)
  await student.go(`/courses/${course}/badges`)
  await title(student, 'Badges')
  await look(student, `badges-student-${window}`)
  await student.go('/badges/mine')
  await title(student, 'My badges')
  await student.page.getByRole('button', { name: new RegExp(`^Public: make it private ?: ${name}$`) }).click()
  await student.page.getByRole('button', { name: new RegExp(`^Private: make it public ?: ${name}$`) }).waitFor()
  await look(student, `my-badges-${window}`)
  await student.page.getByRole('link', { name }).click()
  await title(student, name)
  await look(student, `award-${window}`)
  const other = await program.open('student2', size)
  await other.go(new URL(student.page.url()).pathname)
  await expect.poll(() => other.page.getByText(name).count()).toBe(0)
  expect(await other.problems()).toEqual(['404: /api/reports.award'])

  await press(teacher, /^Take back ?: Ella Novak$/)
  await agree(teacher)
  await says(teacher, 'Nobody has this badge yet.')
  await press(teacher, 'Delete')
  await agree(teacher)
  await title(teacher, 'Badges')
  await expect.poll(() => teacher.page.getByText(name).count()).toBe(0)
  await look(teacher, `badges-after-${window}`)
})

test('a manager has badges for the whole site', long, async () => {
  const admin = await program.open('admin')
  await admin.go('/admin/badges')
  await title(admin, 'Site badges')
  await says(admin, 'There are no badges here yet')
  await admin.page.getByRole('link', { name: 'Add a new badge' }).click()
  await admin.page.getByLabel('A site manager gives it by hand').waitFor()
  await look(admin, 'site-badge')
})

test('nothing is cut off on the smallest phone', long, async () => {
  const teacher = await program.open('teacher', { width: 320, height: 640 })
  const reports = `/courses/${course}/reports`
  const badge = await program.db.selectFrom('badges').select('id').executeTakeFirstOrThrow()
  for (const address of [
    reports,
    ...['logs', 'live-logs', 'activity', 'participation', 'activity-completion'].map((one) => `${reports}/${one}`),
    `/courses/${course}/badges`,
    `/courses/${course}/badges/create`,
    `/badges/${badge.id}/edit`,
    `/badges/${hash}`,
    '/badges/mine',
  ]) {
    await teacher.go(address)
    await teacher.page.getByRole('heading', { level: 1 }).waitFor()
    expect([address, await teacher.problems()]).toEqual([address, []])
  }
})
