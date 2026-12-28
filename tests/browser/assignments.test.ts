import { afterAll, beforeAll, expect, test } from 'vitest'
import { FORM_OPTIONS } from '../../shared/advanced-grading.ts'
import { type Given, type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
let section_id: number
let course_id: number
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/assignments.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  ;({ section_id, course_id } = await program.db
    .selectFrom('activities')
    .select(['section_id', 'course_id'])
    .where('type', '=', 'assignment')
    .orderBy('id')
    .executeTakeFirstOrThrow())
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const choose = ({ page }: Visit, name: string) => page.getByRole('menuitem', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const heading = ({ page }: Visit, name: string) => page.getByRole('heading', { name, exact: true }).first().waitFor()
const at = ({ page }: Visit, path: string | RegExp) =>
  page.waitForURL((url) => (typeof path === 'string' ? url.pathname + url.search === path : path.test(url.pathname + url.search)))
const look = async (visit: Visit, name: string) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual([])
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800 }],
  ['wide', { dark: true }],
]
const day = 86_400_000
const person = (who: Who) => program.db.selectFrom('users').select(['id', 'name']).where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow()
const gradeOf = async (activity_id: number, who: Who) =>
  program.db
    .selectFrom('grades')
    .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
    .select(['grades.points', 'grades.feedback'])
    .where('grade_items.activity_id', '=', activity_id)
    .where('grades.user_id', '=', (await person(who)).id)
    .executeTakeFirst()

/** An assignment of its own, due in two days. */
async function assignment(title: string, settings: Given<'assignments'> = {}, more: Given<'activities'> = {}): Promise<number> {
  const { id } = await make.assignment(
    { section_id, course_id, title, due_at: new Date(Date.now() + 2 * day), ...more },
    { accepts_text: true, accepts_files: true, feedback_files: true, ...settings },
  )
  await program.db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', id).execute()
  return id
}
const sent = async (activity_id: number, who: Who, given: Given<'submissions'> = {}) =>
  make.submission({ activity_id, user_id: (await person(who)).id, status: 'submitted', body: 'A reef is **alive**.\n\n- Corals\n- Fish', ...given })

/** A rubric with two criteria, ready for use. */
async function rubric(activity_id: number) {
  const form = await make.gradingForm({
    activity_id,
    method: 'rubric',
    status: 'ready',
    name: 'Reef rubric',
    options: JSON.stringify({ ...FORM_OPTIONS, comments: true, show_comments: true }),
  })
  await program.db.updateTable('assignments').set({ grading_method: 'rubric' }).where('activity_id', '=', activity_id).execute()
  for (const title of ['Knows the animals', 'Writes clearly']) {
    const { id: grading_criterion_id } = await make.gradingCriterion({ grading_form_id: form.id, title })
    for (const [points, body] of [
      [0, 'Not yet'],
      [1, 'In parts'],
      [2, 'All the way through'],
    ] as const)
      await make.gradingLevel({ grading_criterion_id, points, body })
  }
}

test.each(both)('a student writes, sends, and reads what the teacher said: %s', long, async (name, window) => {
  const who: Who = name === 'phone' ? 'student1' : 'student2'
  const visit = await program.open(who, window)
  const { page } = visit
  const id = await assignment(`Life on a reef ${name}`, { require_statement: true, word_limit: 100, max_files: 2, max_attempts: 3 })
  await visit.go(`/activities/${id}`)
  await heading(visit, 'Submission status')
  await look(visit, `home-empty-${name}`)
  await press(visit, 'Add submission')
  await page.getByLabel('Online text').fill('A reef is built by **tiny animals**.')
  await page.locator('input[type=file]').setInputFiles({ name: 'reef.txt', mimeType: 'text/plain', buffer: Buffer.from('Polyps') })
  await says(visit, 'reef.txt')
  await look(visit, `home-form-${name}`)
  await press(visit, 'Save changes')
  await says(visit, 'Draft saved. It has not been submitted yet.')
  await says(visit, 'Draft (not submitted)')

  // Taking a file away does not throw away what is being written.
  await press(visit, 'Edit submission')
  await page.getByLabel('Online text').fill('A reef is built by polyps.')
  await press(visit, 'Remove reef.txt')
  await agree(visit, 'Remove')
  await page.getByRole('list', { name: 'Saved files' }).waitFor({ state: 'detached' })
  expect(await page.getByLabel('Online text').inputValue()).toBe('A reef is built by polyps.')
  await press(visit, 'Save changes')
  await says(visit, 'A reef is built by polyps.')

  await press(visit, 'Submit assignment')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Submit assignment' }).click()
  await says(visit, 'Tick this before you submit.')
  expect(await visit.problems()).toEqual(['400: /api/assignments.submit'])
  await dialog.getByRole('checkbox').check()
  await look(visit, `home-submit-${name}`)
  await dialog.getByRole('button', { name: 'Submit assignment' }).click()
  await says(visit, 'Your work was submitted.')
  await says(visit, 'Submitted for grading')

  await press(visit, 'Send a newer version')
  await page.getByLabel('Online text').fill('A reef is built by polyps, slowly.')
  await page.getByRole('checkbox').check()
  await press(visit, 'Submit assignment')
  await says(visit, '2 of 3')

  await page.getByText('Comments (0)').click()
  await page.getByLabel('Add a comment').fill('Is this long enough?')
  await press(visit, 'Save comment')
  await says(visit, 'Comments (1)')

  const { id: work } = await program.db.selectFrom('submissions').select('id').where('activity_id', '=', id).orderBy('number', 'desc').executeTakeFirstOrThrow()
  await program.db.updateTable('submissions').set({ status: 'marked' }).where('id', '=', work).execute()
  const item = await program.db.selectFrom('grade_items').select('id').where('activity_id', '=', id).executeTakeFirstOrThrow()
  await program.db.updateTable('grade_items').set({ is_visible: true }).where('id', '=', item.id).execute()
  await make.grade({ grade_item_id: item.id, user_id: (await person(who)).id, points: 85, feedback: 'Say *how* slowly.', graded_by: (await person('teacher')).id })
  await visit.go(`/activities/${id}`)
  await says(visit, 'Say how slowly.')
  await says(visit, '85.00 / 100.00')
  await page.getByText('Attempt 1').click()
  await look(visit, `home-marked-${name}`)
})

test('a teacher makes an assignment with a file for the students', long, async () => {
  const visit = await program.open('teacher')
  const { page } = visit
  await visit.go(`/courses/${course_id}/sections/${section_id}/activities/create/assignment`)
  await page.getByLabel('Name', { exact: false }).first().fill('Coral diary')
  await press(visit, 'Expand all')
  await page.getByLabel('File submissions').uncheck()
  await says(visit, 'With both off, students hand in nothing here.')
  await page.getByLabel('Online text').check()
  await page.getByLabel('Files for students').setInputFiles({ name: 'template.txt', mimeType: 'text/plain', buffer: Buffer.from('Day 1') })
  await page.getByText('template.txt').waitFor()
  await page.getByLabel('Grade type').selectOption('Scale')
  await press(visit, 'Save and display')
  await says(visit, 'Choose a scale.')
  expect(await visit.problems()).toEqual(['400: /api/content.create'])
  await page.getByLabel('Grade type').selectOption('None')
  await press(visit, 'Save and display')
  await heading(visit, 'Coral diary')
  await page.getByRole('link', { name: /template.txt/ }).waitFor()
  await look(visit, 'home-new')
  await visit.go(`${new URL(page.url()).pathname}/edit`)
  await press(visit, 'Expand all')
  await page.getByLabel('Remove template.txt').check()
  await press(visit, 'Save and display')
  await heading(visit, 'Coral diary')
  expect(await page.getByRole('link', { name: /template.txt/ }).count()).toBe(0)
})

test.each(both)('staff see how far the students are: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await assignment(`Summary ${name}`)
  await sent(id, 'student1')
  await visit.go(`/activities/${id}`)
  await heading(visit, 'Grading summary')
  await look(visit, `home-staff-${name}`)
  await visit.go(`/activities/${id}/edit`)
  await page.getByText('Submission types').waitFor()
  await look(visit, `settings-closed-${name}`)
  await press(visit, 'Expand all')
  await page.getByLabel('Word limit').fill('300')
  await page.getByLabel('Maximum attempts').fill('99')
  await press(visit, 'Save and display')
  await page.getByLabel('Maximum attempts').and(page.locator('[aria-invalid=true]')).waitFor()
  expect(await visit.problems()).toEqual(['400: /api/content.change'])
  await look(visit, `settings-${name}`)
  await page.getByLabel('Maximum attempts').fill('3')
  await press(visit, 'Save and display')
  await at(visit, `/activities/${id}`)
  expect(await program.db.selectFrom('assignments').select(['word_limit', 'max_attempts']).where('activity_id', '=', id).executeTakeFirst()).toEqual({
    word_limit: 300,
    max_attempts: 3,
  })
})

test.each(both)('a teacher works through the list: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await assignment(`List ${name}`, { offline_worksheet: true })
  const [first, second, third] = [await person('student1'), await person('student2'), await person('student3')]
  await sent(id, 'student1')
  await sent(id, 'student2', { submitted_at: new Date(Date.now() - 3 * day) })
  await sent(id, 'student3', { status: 'draft', submitted_at: null })
  await visit.go(`/activities/${id}/submissions`)
  await heading(visit, 'Submissions')
  await page.getByRole('row', { name: new RegExp(first.name) }).waitFor()
  await look(visit, `list-${name}`)

  await press(visit, `More actions for ${first.name}`)
  await choose(visit, 'Grant extension')
  await page.getByLabel('Extension due date').fill('2020-01-01T10:00')
  await press(visit, 'Save')
  await says(visit, 'Choose a time after the normal deadline.')
  await page.getByLabel('Extension due date').fill(`${new Date().getFullYear() + 1}-06-01T10:00`)
  await look(visit, `list-extension-${name}`).catch((error) => expect(String(error)).toContain('400: /api/assignments.extend'))
  await press(visit, 'Save')
  await says(visit, 'Extension until')

  await press(visit, 'Go')
  await says(visit, 'Choose what to do.')
  await page.getByLabel('With selected students').selectOption('lock')
  await press(visit, 'Go')
  await says(visit, 'Select at least one student.')
  await page.getByLabel(`Select ${second.name}`).check()
  await press(visit, 'Go')
  await agree(visit, 'Go')
  await says(visit, 'Locked')

  // Marks typed into the list. A wrong one stays, and saving again works.
  await page.getByRole('switch', { name: 'Quick grading' }).click()
  await page.getByLabel(`Grade for ${first.name}`).fill('80')
  await page.getByLabel(`Feedback for ${first.name}`).fill('Good work.')
  await page.getByLabel(`Grade for ${second.name}`).fill('200')
  await press(visit, 'Save all quick grading changes')
  await says(visit, '1 grade was saved. 1 row has a problem.')
  await look(visit, `list-quick-${name}`)
  await page.getByLabel(`Grade for ${second.name}`).fill('70.5')
  await press(visit, 'Save all quick grading changes')
  await says(visit, /^1 grade was saved\.$/)
  expect([await gradeOf(id, 'student1'), await gradeOf(id, 'student2')]).toEqual([
    { points: 80, feedback: 'Good work.' },
    { points: 70.5, feedback: null },
  ])

  // What is typed and not saved is not lost without a question.
  await page.getByLabel(`Grade for ${third.name}`).fill('50')
  await page.getByRole('link', { name: `Grade ${third.name}` }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  expect(await page.getByLabel(`Grade for ${third.name}`).inputValue()).toBe('50')

  await press(visit, 'Release marks')
  await says(visit, '2 students will see their mark and feedback and be told about it.')
  await page.getByRole('dialog').getByRole('button', { name: 'Release marks' }).click()
  await says(visit, 'Marks released.')
  await page.getByLabel('Filter').selectOption('to_mark')
  await says(visit, 'Nothing needs marking')
  await at(visit, `/activities/${id}/submissions?quick=1&show=to_mark`)
  await look(visit, `list-nobody-${name}`)
})

test.each(both)('a teacher marks one student after the other: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await assignment(`Marks ${name}`, {}, { closes_at: new Date(Date.now() + 5 * day) })
  const work = await sent(id, 'student1', { submitted_at: new Date(Date.now() - day) })
  // A file of the example data, because a row alone has nothing on the disk.
  const file = await program.db.selectFrom('files').select('id').where('mime', '=', 'text/plain').where('attachable_type', '=', 'activity').limit(1).executeTakeFirstOrThrow()
  await program.db.updateTable('files').set({ name: 'reef.txt', attachable_type: 'submission', attachable_id: work.id, collection: 'work' }).where('id', '=', file.id).execute()
  const next = await sent(id, 'student2')
  const [first, second, third] = [await person('student1'), await person('student2'), await person('student3')]
  await visit.go(`/submissions/${work.id}`)
  await heading(visit, first.name)
  await press(visit, 'Save changes')
  await says(visit, 'Enter a grade.')
  expect(await visit.problems()).toEqual(['400: /api/assignments.mark'])
  await look(visit, `grader-${name}`)
  await page.getByLabel('Grade out of 100').fill('72.5')
  await page.getByLabel('Feedback comments').fill('Clear and *short*.')
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('My notes') })
  await says(visit, 'notes.txt')

  // Another filter keeps what is typed, another student asks first.
  await page.getByLabel('Which students to go through').selectOption('to_mark')
  await at(visit, `/submissions/${work.id}?show=to_mark`)
  expect(await page.getByLabel('Grade out of 100').inputValue()).toBe('72.5')
  await page.getByRole('link', { name: 'Close the grader' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()

  await press(visit, 'Save and show next')
  await says(visit, 'Mark saved. The student sees it after release.')
  await at(visit, `/submissions/${next.id}?show=to_mark`)
  await heading(visit, second.name)
  expect(await gradeOf(id, 'student1')).toEqual({ points: 72.5, feedback: 'Clear and *short*.' })
  expect(await page.getByLabel('Grade out of 100').inputValue()).toBe('')

  await press(visit, 'Return for another try')
  await page.getByRole('dialog').getByRole('button', { name: 'Return work' }).click()
  await says(visit, 'Say what the student should change.')
  await page.getByLabel('What should the student change?').fill('Say more about the fish.')
  await look(visit, `grader-return-${name}`)
  await page.getByRole('dialog').getByRole('button', { name: 'Return work' }).click()
  await says(visit, 'Returned. Waiting for the student to send it again.')
  await look(visit, `grader-returned-${name}`)

  // Somebody without work gets a mark too.
  await visit.go(`/activities/${id}/submissions?quick=0`)
  await page.getByRole('link', { name: `Grade ${third.name}` }).click()
  await says(visit, 'No submission')
  await page.getByLabel('Grade out of 100').fill('0')
  await press(visit, 'Save changes')
  await says(visit, 'Mark saved. The student sees it after release.')
  await look(visit, `grader-nothing-${name}`)
  expect(await gradeOf(id, 'student3')).toMatchObject({ points: 0 })

  // A colleague changes the mark while the teacher looks at somebody else. Coming back shows the new one, not the one from before.
  const { id: item } = await program.db.selectFrom('grade_items').select('id').where('activity_id', '=', id).executeTakeFirstOrThrow()
  await program.db.updateTable('grades').set({ points: 55 }).where('grade_item_id', '=', item).where('user_id', '=', third.id).execute()
  await page.getByRole('link', { name: 'Previous student' }).click()
  await heading(visit, second.name)
  await page.getByRole('link', { name: 'Next student' }).click()
  await heading(visit, third.name)
  expect(await page.getByLabel('Grade out of 100').inputValue()).toBe('55')
})

test('Back asks before a mark that is not saved is lost', long, async () => {
  const id = await assignment('Back')
  const work = await sent(id, 'student1')
  const visit = await program.open('teacher')
  const { page } = visit
  await visit.go(`/activities/${id}/submissions`)
  await page.locator(`a[href^="/submissions/${work.id}"]`).first().click()
  const comments = page.getByLabel('Feedback comments')
  await comments.fill('Nearly done')
  const back = () => page.evaluate(() => history.back())
  await back()
  await agree(visit, 'Cancel')
  expect(await comments.inputValue()).toBe('Nearly done')
  await at(visit, new RegExp(`^/submissions/${work.id}`))
  await back()
  await agree(visit, 'Leave')
  await at(visit, `/activities/${id}/submissions`)
  await heading(visit, 'Submissions')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a rubric, from writing it to marking with it: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await assignment(`Rubric ${name}`)
  await visit.go(`/activities/${id}/grading-form`)
  await says(visit, 'Markers type one grade.')
  await page.getByLabel('Grading method').selectOption('guide')
  await says(visit, 'Grading method changed.')
  await page.getByLabel('Criterion 1', { exact: true }).fill('Knows the animals')
  await press(visit, 'Save and make it ready')
  await says(visit, 'Enter a number.')
  await look(visit, `guide-${name}`)

  await page.getByLabel('Grading method').selectOption('rubric')
  await says(visit, 'The marker picks one level for each criterion.')
  await page.getByLabel('Criterion 1', { exact: true }).fill('Knows the animals')
  for (const [index, text] of ['Not yet', 'In parts', 'All of them'].entries()) await page.getByLabel(`Level ${index + 1}`, { exact: true }).fill(text)
  await press(visit, 'Copy criterion 1')
  await page.getByLabel('Criterion 2', { exact: true }).fill('Writes clearly')
  await press(visit, 'Move criterion 2 up')
  expect(await page.getByLabel('Criterion 1', { exact: true }).inputValue()).toBe('Writes clearly')
  await page.getByLabel('Markers can write a comment for each criterion').check()
  await press(visit, 'Add comment')
  await page.getByLabel('Comment 1', { exact: true }).fill('Name your sources.')
  await press(visit, 'Save as draft')
  await says(visit, 'Draft saved. Markers cannot use it yet.')
  await press(visit, 'Save and make it ready')
  await says(visit, 'Ready for use')
  // Saving twice did not make them twice.
  expect(
    await program.db
      .selectFrom('grading_criteria')
      .innerJoin('grading_forms', 'grading_forms.id', 'grading_criteria.grading_form_id')
      .select('grading_criteria.id')
      .where('grading_forms.activity_id', '=', id)
      .execute(),
  ).toHaveLength(2)
  await look(visit, `rubric-${name}`)

  const work = await sent(id, 'student1')
  await visit.go(`/submissions/${work.id}`)
  await says(visit, 'Grade: not complete yet')
  await press(visit, 'Save changes')
  await says(visit, 'Choose a level.')
  expect(await visit.problems()).toEqual(['400: /api/assignments.mark'])
  await page
    .getByRole('radio', { name: /All of them/ })
    .first()
    .check()
  await page
    .getByRole('radio', { name: /In parts/ })
    .nth(1)
    .check()
  await page.getByLabel('Add a saved comment to Writes clearly').selectOption('Name your sources.')
  await says(visit, 'Grade: 75 out of 100')
  await look(visit, `grader-rubric-${name}`)
  await press(visit, 'Save changes')
  await says(visit, 'Mark saved. The student sees it after release.')
  expect(await gradeOf(id, 'student1')).toMatchObject({ points: 75 })
})

test.each(both)('other dates for one student or a group: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await assignment(`Dates ${name}`, { max_attempts: 2 })
  const { name: student } = await person('student1')
  await visit.go(`/activities/${id}/assignment-overrides`)
  await says(visit, 'No user overrides yet')
  await press(visit, 'Add user override')
  await press(visit, 'Save')
  await says(visit, 'Choose a student.')
  expect(await visit.problems()).toEqual(['400: /api/assignments.saveOverride'])
  await page.getByLabel('User', { exact: true }).selectOption(student)
  await page.getByLabel('Due date').fill(`${new Date().getFullYear() + 1}-06-01T10:00`)
  await page.getByLabel('Maximum attempts').fill('5')
  await look(visit, `overrides-form-${name}`)
  await press(visit, 'Save')
  await says(visit, 'Override saved.')
  await look(visit, `overrides-${name}`)
  await press(visit, `Edit the override for ${student}`)
  expect(await page.getByLabel('Maximum attempts').inputValue()).toBe('5')
  await press(visit, 'Cancel')
  await press(visit, `Delete the override for ${student}`)
  await agree(visit, 'Delete')
  await says(visit, 'No user overrides yet')
  await press(visit, 'Group overrides')
  await says(visit, 'Give a whole group other dates or more attempts.')
  await at(visit, `/activities/${id}/assignment-overrides?for=group`)
})

test('names stay hidden, marks pass through the workflow and only somebody who may release them does', long, async () => {
  const visit = await program.open('assistant')
  const { page } = visit
  const id = await assignment('Anonymous', { blind: true, workflow: true, allocation: true })
  const { name } = await person('student1')
  const work = await sent(id, 'student1')
  await rubric(id)
  await visit.go(`/activities/${id}/submissions`)
  await says(visit, 'Students are shown as numbers.')
  await says(visit, 'Quick grading is off because this assignment uses a rubric or marking guide.')
  expect(await page.locator('main').innerText()).not.toContain(name)
  await look(visit, 'list-hidden')
  await visit.go(`/submissions/${work.id}`)
  await heading(visit, 'Submitted work')
  expect(await page.locator('body').innerText()).not.toContain(name)
  expect(await page.getByLabel('Marking state').locator('option').allInnerTexts()).toEqual(['Not marked', 'In marking', 'Marking completed'])
  await look(visit, 'grader-hidden')

  const teacher = await program.open('teacher')
  await teacher.go(`/activities/${id}/submissions`)
  await press(teacher, 'Actions')
  await choose(teacher, 'Reveal student names')
  await press(teacher, 'Reveal names')
  await says(teacher, 'Names are visible now.')
  await teacher.page.getByRole('row', { name: new RegExp(name) }).waitFor()
  await look(teacher, 'list-revealed')
})
