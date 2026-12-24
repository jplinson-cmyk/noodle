import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Phase, Strategy } from '../../shared/workshop.ts'
import { type Given, type Make, makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
let section_id: number
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/workshop.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  section_id = (await program.db.selectFrom('activities').select('section_id').where('type', '=', 'workshop').executeTakeFirstOrThrow()).section_id
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const heading = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('heading', { name, exact: typeof name === 'string' })
    .first()
    .waitFor()
const at = ({ page }: Visit, path: string) => page.waitForURL((url) => url.pathname + url.search === path)
const look = async (visit: Visit, name: string) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual([])
}
/** The browser found nothing wrong, the server did. */
const refused = async (visit: Visit, what: string) => expect(await visit.problems()).toEqual([`400: /api/${what}`])
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]
const idOf = async (who: Who) => (await program.db.selectFrom('users').select('id').where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow()).id

/** A workshop of its own, with criteria that fit its strategy. */
async function workshop(title: string, phase: Phase, strategy: Strategy = 'accumulative', settings: Partial<Given<'workshops'>> = {}, criteria = 2): Promise<number> {
  const { id, course_id } = await make.workshop({ section_id, title, due_at: new Date(Date.now() + 86_400_000) }, { phase, strategy, ...settings })
  const is_visible = phase === 'closed'
  await make.gradeItem({ activity_id: id, max_points: 80, is_visible })
  const assessing = await make.gradeItem({ course_id, title: `${title} (assessment)`, max_points: 20, is_visible })
  await program.db.updateTable('workshops').set({ assessment_item_id: assessing.id }).where('activity_id', '=', id).execute()
  for (const description of ['The poem has a clear **picture**.', 'The last line surprises.'].slice(0, criteria)) {
    const { id: workshop_criterion_id } = await make.workshopCriterion({ activity_id: id, description })
    if (strategy === 'rubric') for (const definition of ['Not yet', 'In parts', 'All the way through']) await make.workshopLevel({ workshop_criterion_id, definition })
  }
  return id
}
const work = async (activity_id: number, who: Who, title: string) =>
  (await make.workshopSubmission({ activity_id, user_id: await idOf(who), title, body: 'The moon *hangs* low\n\nover the harbour.' })).id
const reviewed = async (workshop_submission_id: number, who: Who, percent: number | null) => {
  const done = percent === null ? {} : { percent, feedback: 'I could **see** it.', assessed_at: new Date() }
  const { id } = await make.workshopAssessment({ workshop_submission_id, user_id: await idOf(who), ...done })
  if (percent === null) return
  const { activity_id } = await program.db.selectFrom('workshop_submissions').select('activity_id').where('id', '=', workshop_submission_id).executeTakeFirstOrThrow()
  for (const criterion of await program.db.selectFrom('workshop_criteria').select('id').where('activity_id', '=', activity_id).orderBy('position').execute())
    await make.workshopScore({ workshop_assessment_id: id, workshop_criterion_id: criterion.id, points: percent / 10, comment: 'The harbour helps.' })
}

test.each(both)('a teacher writes the assessment form: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const grades = () => page.getByLabel(/mistakes? \(%\)$/).evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
  const id = await workshop(`Mistakes ${name}`, 'setup', 'errors', {}, 0)
  await visit.go(`/activities/${id}/workshop/form`)
  await heading(visit, 'Number of errors')
  await press(visit, 'Save changes')
  await says(visit, 'Write a description.')
  // Lines nobody wrote in go away, but one stays to write in.
  expect(await page.getByLabel('Description').count()).toBe(1)
  await page.getByLabel('Description').fill('The poem has a title.')
  await press(visit, 'Add criterion')
  await page.getByLabel('Description').nth(1).fill('Every line has a verb.')
  await page.getByLabel('Weight').nth(1).fill('2')
  expect(await grades()).toEqual(['67', '33', '0'])
  await page.getByLabel('2 mistakes (%)').fill('45.5')
  await press(visit, 'Add criterion')
  await page.getByLabel('Description').nth(2).fill('No word comes back.')
  // The typed one stays, the others spread again.
  expect(await grades()).toEqual(['75', '45.5', '25', '0'])
  await press(visit, 'Move criterion 3 up')
  await look(visit, `form-errors-${name}`)
  await press(visit, 'Save changes')
  await says(visit, 'Assessment form saved.')
  await visit.go(`/activities/${id}/workshop/form`)
  await expect.poll(() => page.getByLabel('Description').nth(1).inputValue()).toBe('No word comes back.')
  expect(await grades()).toEqual(['75', '45.5', '25', '0'])

  const rubric = await workshop(`Levels ${name}`, 'setup', 'rubric')
  await visit.go(`/activities/${rubric}/workshop/form`)
  await press(visit, 'Remove level 3 of criterion 1')
  await press(visit, 'Remove level 2 of criterion 1')
  await press(visit, 'Save changes')
  await says(visit, 'Add at least two levels with different points.')
  await look(visit, `form-rubric-${name}`)
  await page.getByRole('button', { name: 'Add level' }).first().click()
  await page.getByLabel('Level 2').first().fill('Bright and clear')
  await press(visit, 'Remove criterion 2')
  await agree(visit, 'Remove')
  await press(visit, 'Save changes')
  await says(visit, 'Assessment form saved.')
  expect(await program.db.selectFrom('workshop_criteria').select('id').where('activity_id', '=', rubric).execute()).toHaveLength(1)
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a student hands in work, changes it and takes it back: %s', long, async (name, window) => {
  const visit = await program.open('student1', window)
  const { page } = visit
  const id = await workshop(`Poems ${name}`, 'submission', 'comments', { files_mode: 'optional', max_files: 2, submission_instructions: 'One poem, **no rhyme**.' })
  const mine = () => program.db.selectFrom('workshop_submissions').selectAll().where('activity_id', '=', id).execute()
  const form = `/activities/${id}/workshop/submit`
  await visit.go(form)
  await heading(visit, 'Add submission')
  await press(visit, 'Save changes')
  await says(visit, 'Enter a title.')
  await look(visit, `submit-errors-${name}`)
  await page.getByLabel('Title').fill('Harbour at night')
  await press(visit, 'Save changes')
  await says(visit, 'Write something or add a file.')
  await refused(visit, 'workshop.submit')
  await page.getByLabel('Text').fill('The moon hangs low.')
  await page.locator('input[type=file]').setInputFiles({ name: 'poem.txt', mimeType: 'text/plain', buffer: Buffer.from('The moon hangs low.') })
  await says(visit, 'poem.txt')
  await press(visit, 'Save changes')
  await says(visit, 'Your work was handed in.')
  await at(visit, `/activities/${id}`)
  expect((await mine()).map((one) => one.title)).toEqual(['Harbour at night'])

  await visit.go(form)
  await heading(visit, 'Edit submission')
  await look(visit, `submit-${name}`)
  await press(visit, 'Remove poem.txt')
  await press(visit, 'Save changes')
  await at(visit, `/activities/${id}`)
  await visit.go(form)
  expect(await page.getByText('poem.txt').count()).toBe(0)
  await press(visit, 'Delete')
  await agree(visit, 'Delete')
  await says(visit, 'Your work was taken back.')
  await at(visit, `/activities/${id}`)
  expect(await mine()).toEqual([])
})

test.each(both)('a student assesses one after the other: %s', long, async (name, window) => {
  const visit = await program.open('student1', window)
  const { page } = visit
  const strategy = name === 'phone' ? 'accumulative' : 'rubric'
  const id = await workshop(`Reading ${name}`, 'assessment', strategy, { feedback_mode: 'required', assessment_instructions: 'Be **kind** and exact.' })
  const [first, second] = [await work(id, 'student2', 'Harbour at night'), await work(id, 'student3', 'Rain')]
  for (const one of [first, second]) await reviewed(one, 'student1', null)
  const address = (one: number) => `/activities/${id}/workshop/submissions/${one}/assess`
  const fill = async () => {
    for (const index of [0, 1]) {
      if (strategy === 'rubric') await page.getByLabel('In parts').nth(index).check()
      else await page.getByLabel('Grade (0 to 10)').nth(index).fill('7.5')
    }
    await page.getByLabel(/^Overall feedback/).fill('A strong start.')
  }

  await visit.go(address(first))
  await heading(visit, 'Harbour at night')
  await press(visit, 'Save and close')
  await says(visit, 'Fill in the grade for criterion 1.')
  await says(visit, 'Fill in the overall feedback.')
  await look(visit, `assess-errors-${name}`)
  await fill()
  await press(visit, 'Save and show next')
  await at(visit, address(second))
  await heading(visit, 'Rain')
  // The next one starts empty.
  expect(await page.getByLabel(/^Overall feedback/).inputValue()).toBe('')
  expect(await page.getByRole('button', { name: 'Save and show next' }).count()).toBe(0)
  await fill()
  await press(visit, 'Save and continue editing')
  await expect
    .poll(async () => (await program.db.selectFrom('workshop_assessments').select('percent').where('workshop_submission_id', '=', second).execute())[0]?.percent)
    .not.toBeNull()
  expect(new URL(page.url()).pathname).toBe(address(second))
  await press(visit, 'Save and close')
  await at(visit, `/activities/${id}`)
  await visit.go(address(first))
  expect(await page.getByLabel(/^Overall feedback/).inputValue()).toBe('A strong start.')
  expect(await visit.problems()).toEqual([])

  // When the phase is over it is there to read.
  await program.db.updateTable('workshops').set({ phase: 'evaluation' }).where('activity_id', '=', id).execute()
  await visit.go(address(first))
  await heading(visit, 'Your assessment')
  expect(await page.getByRole('button', { name: /^Save/ }).count()).toBe(0)
  await look(visit, `assessed-${name}`)
})

test.each(both)('staff write an example, students compare: %s', long, async (name, window) => {
  const id = await workshop(`Examples ${name}`, 'submission', 'accumulative', { examples_mode: 'voluntary' })
  const teacher = await program.open('teacher', window)
  await teacher.go(`/activities/${id}/workshop/examples/new`)
  await heading(teacher, 'Add example submission')
  await teacher.page.getByLabel('Title').fill('A model poem')
  await teacher.page.getByLabel('Text').fill('Three gulls. One boat.')
  await press(teacher, 'Save and assess')
  await teacher.page.waitForURL(/\/submissions\/\d+\/assess$/)
  await heading(teacher, 'Reference assessment')
  for (const [index, grade] of ['9', '7'].entries()) await teacher.page.getByLabel('Grade (0 to 10)').nth(index).fill(grade)
  await press(teacher, 'Save')
  await says(teacher, 'Assessment saved.')
  await look(teacher, `reference-${name}`)

  const student = await program.open('student2', window)
  await student.go(new URL(teacher.page.url()).pathname)
  await heading(student, 'A model poem')
  expect(await student.page.getByText('Reference assessment').count()).toBe(0)
  for (const index of [0, 1]) await student.page.getByLabel('Grade (0 to 10)').nth(index).fill('5')
  await press(student, 'Save')
  await heading(student, 'Reference assessment')
  await says(student, 'Grade you gave: 50%')
  await says(student, 'Grade given: 80%')
  await look(student, `compared-${name}`)
})

test.each(both)('a teacher decides who assesses whom: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await workshop(`Pairs ${name}`, 'submission')
  for (const who of ['student1', 'student2', 'student3'] as const) await work(id, who, `Poem of ${who}`)
  const pairs = async () =>
    (
      await program.db
        .selectFrom('workshop_assessments as a')
        .innerJoin('workshop_submissions as s', 's.id', 'a.workshop_submission_id')
        .select('a.id')
        .where('s.activity_id', '=', id)
        .execute()
    ).length
  await visit.go(`/activities/${id}/workshop/allocations`)
  await page.getByLabel('Random allocation').click()
  await page.getByLabel('Number of reviews').fill('0')
  await press(visit, 'Allocate now')
  await says(visit, 'Enter a whole number from 1 to 30.')
  await look(visit, `random-${name}`)
  await page.getByLabel('Number of reviews').fill('1')
  await press(visit, 'Allocate now')
  await says(visit, '3 allocations added.')
  await page.getByRole('region', { name: 'Allocations' }).waitFor()
  await look(visit, `manual-${name}`)

  await page
    .getByRole('button', { name: /^Remove .* as assessor of/ })
    .first()
    .click()
  await agree(visit, 'Remove')
  await says(visit, 'Allocation removed.')
  expect(await pairs()).toBe(2)
  await press(visit, 'Add')
  await says(visit, 'Choose a person.')
  // Work of the first in the list, by the last student, who handed in nothing.
  await page.getByLabel('Work of').selectOption({ index: 1 })
  const reviewers = page.getByLabel('Is assessed by', { exact: true })
  await reviewers.selectOption({ index: (await reviewers.locator('option').count()) - 1 })
  const chosen = await reviewers.inputValue()
  await press(visit, 'Add')
  await expect.poll(pairs).toBe(3)
  await expect.poll(() => reviewers.inputValue()).toBe('')
  await reviewers.selectOption(chosen)
  await press(visit, 'Add')
  await says(visit, 'This person already assesses that work.')
  await refused(visit, 'workshop.allocate')

  await page.getByLabel('Scheduled allocation').click()
  await page.getByLabel('Allocate at random when the submission phase ends').check()
  await press(visit, 'Save changes')
  await says(visit, 'Saved.')
  await look(visit, `scheduled-${name}`)
  const { scheduled_allocation } = await program.db.selectFrom('workshops').select('scheduled_allocation').where('activity_id', '=', id).executeTakeFirstOrThrow()
  expect(scheduled_allocation).toMatchObject({ enabled: true, count: 3 })
})

test.each(both)('a teacher corrects both grades, the author reads them: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await workshop(`Marks ${name}`, 'evaluation')
  const poem = await work(id, 'student1', 'Harbour at night')
  await reviewed(poem, 'student2', 80)
  await reviewed(poem, 'student3', 60)
  const address = `/activities/${id}/workshop/submissions/${poem}`
  await visit.go(address)
  await page.getByLabel('Override grade for submission (0 to 80)').fill('81')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.locator('[aria-invalid=true]').first().waitFor()
  await refused(visit, 'workshop.saveGrade')
  await page.getByLabel('Override grade for submission (0 to 80)').fill('72.5')
  await page.getByLabel('Feedback for the author').fill('The gulls made me smile.')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await says(visit, 'Grade for submission: 72.5 of 80')
  await page.getByLabel('Assessment weight').first().fill('0')
  await page.getByLabel('Feedback for the assessor').first().fill('Say why.')
  await page
    .getByRole('button', { name: /^Save changes to the assessment by/ })
    .first()
    .click()
  await expect
    .poll(async () =>
      (await program.db.selectFrom('workshop_assessments').select('weight').where('workshop_submission_id', '=', poem).orderBy('id').execute()).map((one) => one.weight),
    )
    .toEqual([0, 1])
  await look(visit, `submission-${name}`)
  // The other half of the page keeps what is in it.
  expect(await page.getByLabel('Feedback for the author').inputValue()).toBe('The gulls made me smile.')

  await program.db.updateTable('workshops').set({ phase: 'closed' }).where('activity_id', '=', id).execute()
  await program.db.updateTable('grade_items').set({ is_visible: true }).where('activity_id', '=', id).execute()
  const author = await program.open('student1', window)
  await author.go(address)
  await heading(author, 'Assessment 1')
  expect(await author.page.getByText(/Assessment by/).count()).toBe(0)
  await look(author, `author-${name}`)
})

test.each(both)('a teacher adds a workshop and changes its settings: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const { course_id } = await program.db.selectFrom('sections').select('course_id').where('id', '=', section_id).executeTakeFirstOrThrow()
  await visit.go(`/courses/${course_id}/sections/${section_id}/activities/create/workshop`)
  await page.getByLabel('Name', { exact: true }).fill(`Haiku ${name}`)
  await page.getByRole('button', { name: 'Expand all' }).click()
  await page.getByLabel('Grading strategy').selectOption('Rubric')
  await page.getByLabel('Submission grade to pass').fill('90')
  await page.getByLabel('Start the assessment phase after the deadline').check()
  await press(visit, 'Save and display')
  await says(visit, 'The pass mark cannot be more than the grade for submission.')
  await refused(visit, 'content.create')
  await look(visit, `settings-${name}`)
  await page.getByLabel('Submission grade to pass').fill('40')
  await press(visit, 'Save and display')
  await says(visit, 'Set a due date first: the switch happens at the submission deadline.')
  await refused(visit, 'content.create')
  await page.getByLabel('Start the assessment phase after the deadline').uncheck()
  await press(visit, 'Save and display')
  await heading(visit, 'Setup phase')
  await look(visit, `home-setup-${name}`)

  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Expand all' }).click()
  expect(await page.getByLabel('Submission grade to pass').inputValue()).toBe('40')
  await page.getByLabel('Instructions for submission').fill('Three lines.')
  await press(visit, 'Save and display')
  await says(visit, 'Three lines.')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher takes a workshop to its end: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const id = await workshop(`Planner ${name}`, 'assessment', 'accumulative', { conclusion: 'Well done, **all**.' })
  const poem = await work(id, 'student1', 'Harbour at night')
  await reviewed(poem, 'student2', 80)
  await reviewed(poem, 'student3', 60)
  await work(id, 'student2', 'Rain')
  await visit.go(`/activities/${id}`)
  await heading(visit, 'Grades report')
  await look(visit, `home-assessment-${name}`)
  await press(visit, /^Switch to the next phase/)
  await agree(visit, 'Switch to the next phase')
  await heading(visit, 'Grading evaluation')
  await page.getByLabel('Comparison of assessments').selectOption('Strict')
  await press(visit, 'Re-calculate grades')
  await says(visit, 'Grades calculated.')
  await look(visit, `home-evaluation-${name}`)
  await press(visit, 'Switch to the next phase: Closed')
  await agree(visit, 'Switch to the next phase')
  await says(visit, 'Current phase: Closed')
  await look(visit, `home-closed-${name}`)

  const author = await program.open('student1', window)
  await author.go(`/activities/${id}`)
  await heading(author, 'Your grades')
  await says(author, '56 of 80')
  await says(author, 'Well done')
  await look(author, `home-author-${name}`)
})

test.each(both)('the way in for a student: %s', long, async (name, window) => {
  const visit = await program.open('student1', window)
  const id = await workshop(`Way in ${name}`, 'setup', 'accumulative', { examples_mode: 'voluntary', submission_instructions: 'One poem.' })
  await make.workshopSubmission({ activity_id: id, user_id: await idOf('teacher'), title: 'A model poem', body: 'Three gulls.', example_number: 1 })
  await visit.go(`/activities/${id}`)
  await says(visit, 'The workshop is being set up.')
  await program.db.updateTable('workshops').set({ phase: 'submission' }).where('activity_id', '=', id).execute()
  await visit.go(`/activities/${id}`)
  await says(visit, 'You have not handed in your work.')
  await look(visit, `home-submission-${name}`)
  await visit.page.getByRole('link', { name: 'Add submission' }).last().click()
  await at(visit, `/activities/${id}/workshop/submit`)
  await work(id, 'student1', 'Harbour at night')
  await reviewed(await work(id, 'student2', 'Rain'), 'student1', null)
  await program.db.updateTable('workshops').set({ phase: 'assessment' }).where('activity_id', '=', id).execute()
  await visit.go(`/activities/${id}`)
  await heading(visit, 'Assigned submissions to assess')
  await look(visit, `home-student-${name}`)
  await visit.page.getByRole('link', { name: 'Assess: Rain' }).click()
  await heading(visit, 'Assessment form')
})
