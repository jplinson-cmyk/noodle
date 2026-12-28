import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Given, type Make, makers, questionKinds, quizReview, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
let make: Make
let section_id: number
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/quizzes.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  ;({ section_id } = await program.db.selectFrom('activities').select('section_id').where('type', '=', 'quiz').orderBy('id').executeTakeFirstOrThrow())
}, 240_000)
afterAll(() => program?.stop(), 120_000)

const long = { timeout: 120_000 }
const press = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first()
    .click()
const follow = ({ page }: Visit, name: string | RegExp) =>
  page
    .getByRole('link', { name, exact: typeof name === 'string' })
    .first()
    .click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first().waitFor()
const heading = ({ page }: Visit, name: string) => page.getByRole('heading', { name, exact: true }).first().waitFor()
const at = ({ page }: Visit, path: string | RegExp) =>
  page.waitForURL((url) => (typeof path === 'string' ? url.pathname + url.search === path : path.test(url.pathname + url.search)))
/** expected: what the server said no to just before, on purpose. */
const look = async (visit: Visit, name: string, ...expected: string[]) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual(expected)
}
const sizes: [string, Look][] = [
  ['phone', { width: 390, height: 800 }],
  ['wide', { dark: true }],
]
const everything = { ...quizReview.closed }
const accepted = {
  content: {
    items: [
      { id: 'i1', text: 'Mercury' },
      { id: 'i2', text: 'Venus' },
      { id: 'i3', text: 'Earth' },
    ],
  },
  answer_key: { order: ['i1', 'i2', 'i3'] },
}

const personOf = (who: Who) => program.db.selectFrom('users').select(['id', 'name']).where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow()
const saved = async (attempt: number, type: string) => {
  const rows = await program.db.selectFrom('quiz_answers').select(['question', 'response']).where('quiz_attempt_id', '=', attempt).execute()
  return rows.find((row) => (row.question as { type: string }).type === type)?.response
}
const newest = async (activity_id: number) =>
  (await program.db.selectFrom('quiz_attempts').select('id').where('activity_id', '=', activity_id).orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow()).id

/** Three pages: text and choices, typed answers, and an essay. */
async function bigQuiz(settings: Given<'quizzes'> = {}, activity: Given<'activities'> = {}) {
  const quiz = await make.quiz({ section_id, title: 'The planets around us', intro: 'Read each question twice.', ...activity }, { max_attempts: null, ...settings })
  const { id: section } = await make.quizSection({ activity_id: quiz.id, heading: 'Warming up' })
  const on = (page: number) => ({ page, section_id: section })
  await make.questionIn(quiz, 'description', {}, on(1))
  await make.questionIn(quiz, 'single_choice', {}, on(1))
  await make.questionIn(quiz, 'multiple_choice', {}, on(1))
  await make.questionIn(quiz, 'short_answer', {}, on(2))
  await make.questionIn(quiz, 'matching', {}, on(2))
  await make.questionIn(quiz, 'single_choice', { type: 'ordering', name: 'Order of the planets', text: 'Put the planets in order from the Sun.', ...accepted }, on(2))
  await make.questionIn(quiz, 'essay', { content: { format: 'editor', lines: 6, attachments: 2 } }, on(3))
  return quiz.id
}

test.each(sizes)('a student goes through a quiz: %s', long, async (name, window) => {
  const quiz = await bigQuiz({ show_user_picture: name === 'wide' ? 'small' : 'none' })
  const visit = await program.open('student3', window)
  const { page } = visit
  await visit.go(`/activities/${quiz}`)
  await says(visit, 'Attempts allowed: Unlimited')
  await look(visit, `home-${name}`)
  await press(visit, 'Attempt quiz')
  await at(visit, /^\/attempts\/\d+$/)
  const id = await newest(quiz)

  await heading(visit, 'Question 1')
  await page.getByLabel(/Mercury$/).check()
  await page
    .getByLabel(/Venus$/)
    .last()
    .check()
  await page.getByRole('button', { name: 'Flag question' }).last().click()
  await says(visit, 'Remove flag')
  await page.getByText('Answers save as you go').waitFor()
  await look(visit, `attempt-${name}`)

  await press(visit, 'Next page')
  await at(visit, `/attempts/${id}?page=2`)
  await heading(visit, 'Question 3')
  // Whoever uses a keyboard or a screen reader starts at the top of the new page.
  await page.waitForFunction(() => document.activeElement?.id === 'questions')
  await page.getByLabel('Type a short answer.').fill('Paris')
  await page.getByLabel('Dog').selectOption('Barks')
  await press(visit, /^Move down:/)
  await look(visit, `attempt-2-${name}`)

  // What was typed a moment ago is saved before the page changes.
  await press(visit, 'Next page')
  await heading(visit, 'Question 6')
  expect(await saved(id, 'short_answer')).toEqual({ text: 'Paris' })
  await page.locator('textarea').fill('Because the axis is **tilted**.')
  await page.locator('input[type=file]').setInputFiles({ name: 'drawing.txt', mimeType: 'text/plain', buffer: Buffer.from('A globe and a lamp') })
  await page.getByRole('link', { name: 'drawing.txt' }).waitFor()
  await press(visit, 'Put drawing.txt in the text')
  await says(visit, 'Answers save as you go')
  await look(visit, `attempt-3-${name}`)

  await press(visit, 'Finish attempt ...')
  await at(visit, `/attempts/${id}/summary`)
  await heading(visit, 'Summary of attempt')
  expect(await page.getByRole('row', { name: /Flagged/ }).count()).toBe(1)
  await look(visit, `summary-${name}`)
  await press(visit, 'Submit all and finish')
  await heading(visit, 'Submit all your answers and finish?')
  await look(visit, `submit-${name}`)
  await page.getByRole('dialog').getByRole('button', { name: 'Submit all and finish' }).click()

  await at(visit, `/attempts/${id}/review`)
  await says(visit, 'Your answers were submitted.')
  await says(visit, 'Not yet graded')
  await says(visit, 'Requires grading')
  await look(visit, `review-${name}`)
  if (name === 'phone') await page.getByText('Quiz navigation').click()
  await press(visit, 'Show one page at a time')
  expect(await page.getByRole('heading', { name: 'Question 3' }).count()).toBe(0)
  await page.getByRole('link', { name: /Requires grading$/ }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), follow(visit, 'drawing.txt')])
  expect(file.suggestedFilename()).toBe('drawing.txt')
  await visit.go(`/activities/${quiz}`)
  await heading(visit, 'Your attempts')
  await look(visit, `home-after-${name}`)
})

test('without a connection answers are kept, and they arrive when it is back', long, async () => {
  const quiz = await bigQuiz()
  const visit = await program.open('student2', { width: 390, height: 800 })
  const { page } = visit
  await visit.go(`/activities/${quiz}`)
  await press(visit, 'Attempt quiz')
  await heading(visit, 'Question 1')
  const id = await newest(quiz)
  await page.context().setOffline(true)
  await page.getByLabel(/Mercury$/).check()
  await says(visit, 'There is no connection. Your last answers are not saved yet.')
  if (shots) await visit.shot(`${shots}/offline.png`)
  // It does not go on without them.
  await press(visit, 'Next page')
  await page.waitForFunction(() => document.activeElement?.id === 'not-saved')
  expect(await saved(id, 'single_choice')).toBeNull()

  await page.context().setOffline(false)
  await says(visit, 'Answers save as you go')
  expect(await saved(id, 'single_choice')).toEqual({ selected: ['a1'] })
  await visit.problems()

  // The page goes away before the site has an answer. The next one brings it.
  await page.route('**/api/quizzes.save*', (route) => route.abort())
  await page
    .getByLabel(/Venus$/)
    .first()
    .check()
  await says(visit, 'There is no connection. Your last answers are not saved yet.')
  page.once('dialog', (dialog) => dialog.accept())
  await page.unroute('**/api/quizzes.save*')
  await page.goto(`${program.url}/attempts/${id}`)
  await says(visit, 'Answers save as you go')
  expect(await saved(id, 'single_choice')).toEqual({ selected: ['a2'] })
  expect(
    await page
      .getByLabel(/Venus$/)
      .first()
      .isChecked(),
  ).toBe(true)
})

test('two windows do not write over each other', long, async () => {
  const quiz = await bigQuiz({ questions_per_page: 0 })
  const one = await program.open('student4')
  await one.go(`/activities/${quiz}`)
  await press(one, 'Attempt quiz')
  await heading(one, 'Question 1')
  const id = await newest(quiz)
  const two = await program.open('student4', { width: 390, height: 800 })
  await two.go(`/attempts/${id}?page=2`)
  await one.go(`/attempts/${id}?page=2`)
  await one.page.getByLabel('Type a short answer.').fill('Paris')
  await says(one, 'Answers save as you go')
  await expect.poll(() => saved(id, 'short_answer')).toEqual({ text: 'Paris' })

  await two.page.getByLabel('Type a short answer.').fill('Lyon')
  await says(two, 'This answer was changed in another window. Which one do you want to keep?')
  await says(two, 'The other one: Paris')
  await look(two, 'two-windows', '409: /api/quizzes.save')
  expect(await saved(id, 'short_answer')).toEqual({ text: 'Paris' })
  await press(two, 'Keep the answer above')
  await expect.poll(() => saved(id, 'short_answer')).toEqual({ text: 'Lyon' })
  await two.page.getByText('Which one do you want to keep?').waitFor({ state: 'detached' })

  // Handed in elsewhere: what is typed after that does not disappear without a word.
  await one.go(`/attempts/${id}/summary`)
  await press(one, 'Submit all and finish')
  await one.page.getByRole('dialog').getByRole('button', { name: 'Submit all and finish' }).click()
  await at(one, `/attempts/${id}/review`)
  await two.page.getByLabel('Type a short answer.').fill('Marseille')
  await heading(two, 'This attempt has ended')
  await says(two, 'Marseille')
  if (shots) await two.shot(`${shots}/ended.png`)
  await press(two, 'Continue')
  await at(two, `/attempts/${id}/review`)
})

test('when time runs out the last letters still count', long, async () => {
  const quiz = await bigQuiz({ time_limit_minutes: 1, max_attempts: 1 })
  const visit = await program.open('student5', { width: 390, height: 800 })
  const { page } = visit
  await visit.go(`/activities/${quiz}`)
  await press(visit, 'Attempt quiz')
  await says(visit, /You have 1 minute\./)
  await look(visit, 'start')
  await press(visit, 'Start attempt')
  await heading(visit, 'Question 1')
  const id = await newest(quiz)
  await program.db
    .updateTable('quiz_attempts')
    .set({ started_at: new Date(Date.now() - 48_000), expires_at: new Date(Date.now() + 12_000) })
    .where('id', '=', id)
    .execute()
  await visit.go(`/attempts/${id}?page=2`)
  await says(visit, 'Less than 1 minute left.')
  await look(visit, 'clock')
  await page.getByLabel('Type a short answer.').pressSequentially('Paris and some more words', { delay: 350 })
  await at(visit, `/attempts/${id}/review`)
  await says(visit, 'Time is up. Your saved answers were submitted.')
  expect((await saved(id, 'short_answer')) as { text: string }).toMatchObject({ text: expect.stringMatching(/^Paris and/) })
  await look(visit, 'time-up')
})

test('check, a hint and another try', long, async () => {
  const review = { ...quizReview, during: { ...everything, overall: false } }
  const quiz = await make.quiz({ section_id, title: 'Practice' }, { behaviour: 'interactive', review, questions_per_page: 0 })
  await make.questionIn(quiz, 'true_false', { answer_key: { ...questionKinds.true_false.answer_key, hints: [{ text: 'Think about the seasons.' }] } }, { page: 1 })
  await make.questionIn(quiz, 'single_choice', {}, { page: 1 })
  const visit = await program.open('student3', { width: 390, height: 800 })
  const { page } = visit
  await visit.go(`/activities/${quiz.id}`)
  await press(visit, 'Attempt quiz')
  await heading(visit, 'Question 1')
  await press(visit, 'Check question 1')
  await says(visit, 'Answer the question before you check it.')
  await visit.problems()
  await page.getByLabel(/False$/).check()
  await press(visit, 'Check question 1')
  await says(visit, 'That is not right yet.')
  await says(visit, 'Think about the seasons.')
  await look(visit, 'hint')
  await press(visit, 'Try again')
  await says(visit, 'Tries left: 1')
  await page.getByLabel(/True$/).check()
  await press(visit, 'Check question 1')
  await says(visit, 'Yes, once a year.')
  await press(visit, 'Check question 2')
  await says(visit, 'Answer the question before you check it.')
  await look(visit, 'checked', '400: /api/quizzes.check')
})

test.each(sizes)('a teacher previews, reads the results and marks: %s', long, async (name, window) => {
  const quiz = await bigQuiz()
  const essay = 'Because the axis of the Earth is tilted.'
  for (const [who, given] of [
    ['student1', 'a1'],
    ['student2', 'a2'],
    ['student3', 'a1'],
  ] as const) {
    const visit = await program.open(who)
    await visit.go(`/activities/${quiz}`)
    await press(visit, 'Attempt quiz')
    await heading(visit, 'Question 1')
    await visit.page.locator(`input[type=radio]`).nth(0).waitFor()
    await visit.page
      .getByLabel(given === 'a1' ? /Mercury$/ : /Venus$/)
      .first()
      .check()
    await visit.go(`/attempts/${await newest(quiz)}?page=3`)
    await visit.page.locator('textarea').fill(essay)
    await press(visit, 'Finish attempt ...')
    await press(visit, 'Submit all and finish')
    await visit.page.getByRole('dialog').getByRole('button', { name: 'Submit all and finish' }).click()
    await at(visit, /review$/)
    await visit.page.context().close()
  }

  const visit = await program.open('teacher', window)
  const { page } = visit
  const report = (path = '') => visit.go(`/activities/${quiz}/reports${path}`)
  await visit.go(`/activities/${quiz}`)
  await says(visit, 'Attempts: 3')
  await look(visit, `staff-${name}`)
  await follow(visit, 'Preview quiz')
  await says(visit, /^This is a preview\./)
  await press(visit, 'Next page')
  await press(visit, 'Next page')
  await page.locator('textarea').fill('Typed before.')
  await press(visit, 'Fill in right answers')
  if (name === 'phone') await page.getByText('Quiz navigation').click()
  await page.getByRole('link', { name: /^Question 5\b.*Answer saved/ }).waitFor()
  expect(await page.locator('textarea').inputValue()).toBe('Typed before.')
  await press(visit, 'Previous page')
  await press(visit, 'Previous page')
  await page.waitForFunction(() => document.querySelector('input:checked'))
  await look(visit, `preview-${name}`)
  await press(visit, 'Submit and finish')
  await says(visit, /^Marks: 5\.00 \/ 6\.00$/)
  await look(visit, `previewed-${name}`)

  await report('/manual-grading')
  await press(visit, /^Grade 3 attempts/)
  await heading(visit, 'Question 6: Seasons')
  await page.getByLabel('Mark out of 1.00').first().fill('7')
  await press(visit, 'Save and go to next page')
  await says(visit, 'The mark cannot be above 1.')
  await look(visit, `manual-${name}`)
  for (const [index, mark] of ['1', '0.5', '0'].entries()) await page.getByLabel('Mark out of 1.00').nth(index).fill(mark)
  await page.getByLabel('Comment').first().fill('Well **explained**.')
  await press(visit, 'Save and go to next page')
  await says(visit, '3 marks saved.')
  await heading(visit, 'Questions that need grading')

  await report()
  await says(visit, '3 rows')
  await says(visit, 'Overall average')
  await page
    .getByLabel(/^Select attempt 1 of/)
    .first()
    .check()
  await says(visit, '1 attempt selected')
  await look(visit, `grades-${name}`)
  await press(visit, 'Dry run')
  await says(visit, 'No mark would change.')
  await page.getByText('What to include in the report').click()
  await page.getByLabel('Attempts that are').selectOption('In progress')
  await says(visit, 'No attempts to show')
  await look(visit, `filters-${name}`)
  await page.getByLabel('Attempts that are').selectOption('In any state')
  await page
    .getByLabel(/^Select attempt 1 of/)
    .first()
    .check()
  await press(visit, 'Delete selected attempts')
  await heading(visit, 'Delete 1 attempt?')
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await says(visit, '1 attempt deleted.')
  await says(visit, '2 rows')
  await press(visit, 'Download')
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /csv/ }).click()])
  expect(file.suggestedFilename()).toMatch(/\.csv$/)

  await press(visit, 'Other reports')
  await page.getByRole('menuitem', { name: 'Responses' }).click()
  await heading(visit, 'Responses')
  await says(visit, 'Because the axis of the Earth is tilted.')
  await look(visit, `responses-${name}`)
  await report('/statistics')
  await heading(visit, 'Quiz structure analysis')
  await look(visit, `statistics-${name}`)

  await report()
  await follow(visit, /^Review attempt 1/)
  await press(visit, /^Make comment or override mark for question 1/)
  await page.getByLabel('Mark out of 1').fill('0.75')
  await look(visit, `mark-${name}`)
  await program.db
    .updateTable('quiz_answers')
    .set({ points: 0.25 })
    .where('quiz_attempt_id', '=', Number(page.url().match(/attempts\/(\d+)/)?.[1]))
    .where('position', '=', 2)
    .execute()
  await press(visit, 'Save')
  await says(visit, /^Someone else marked this after you opened the page: 0.25/)
  await look(visit, `marked-by-two-${name}`, '400: /api/quizzes.mark')
  await press(visit, 'Save')
  await says(visit, 'Mark saved.')
  await says(visit, 'Mark 0.75 out of 1.00')
})

test.each(sizes)('a teacher gives overrides and changes the settings: %s', long, async (name, window) => {
  const quiz = await bigQuiz({ time_limit_minutes: 30 }, { closes_at: new Date(Date.now() + 86_400_000 * 10) })
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/activities/${quiz}/overrides`)
  await says(visit, 'No user overrides yet')
  await look(visit, `no-overrides-${name}`)
  await press(visit, 'Add user override')
  await page.getByLabel('User', { exact: true }).selectOption({ label: (await personOf('student1')).name })
  await press(visit, 'Save')
  await says(visit, 'Change at least one setting, or there is nothing to override.')
  await page.getByLabel('Time limit in minutes').fill('45')
  await page.getByLabel('Attempts allowed').selectOption('Unlimited')
  await look(visit, `override-form-${name}`, '400: /api/quizzes.saveOverride')
  await press(visit, 'Save')
  await says(visit, 'Override saved.')
  await page.getByRole('cell', { name: '45 minutes' }).waitFor()
  await look(visit, `overrides-${name}`)
  await press(visit, /^Delete the override for/)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await says(visit, 'Override deleted.')

  await visit.go(`/activities/${quiz}/edit`)
  await press(visit, 'Expand all')
  await page.getByLabel('How questions behave').selectOption('Immediate feedback')
  expect(await page.getByLabel('Whether correct, During the attempt').isChecked()).toBe(true)
  await page.getByLabel('Require password').fill('comet')
  await page.getByLabel('Feedback 1', { exact: true }).fill('Very good!')
  await page.getByLabel('Grade boundary below feedback 1').fill('80')
  await look(visit, `settings-${name}`)
  await page.getByLabel('Grade boundary below feedback 1').fill('80%')
  await press(visit, 'Save and display')
  await at(visit, `/activities/${quiz}`)
  const bands = await program.db.selectFrom('quiz_feedback_bands').select('text').where('activity_id', '=', quiz).execute()
  expect(bands).toContainEqual({ text: 'Very good!' })

  const student = await program.open('student1', window)
  await student.go(`/activities/${quiz}`)
  await press(student, 'Attempt quiz')
  await student.page.getByLabel('Quiz password').fill('meteor')
  await press(student, 'Start attempt')
  await says(student, 'That is not the password of this quiz.')
  await look(student, `password-${name}`, '400: /api/quizzes.start')
  await student.page.getByLabel('Quiz password').fill('comet')
  await press(student, 'Start attempt')
  await heading(student, 'Question 1')
})

test('the pages fit a small window', long, async () => {
  const quiz = await program.db.selectFrom('activities').select('id').where('type', '=', 'quiz').orderBy('id').executeTakeFirstOrThrow()
  const teacher = await program.open('teacher', { width: 320 })
  for (const path of ['', '/edit', '/preview', '/overrides', '/reports', '/reports/responses', '/reports/statistics', '/reports/manual-grading']) {
    await teacher.go(`/activities/${quiz.id}${path}`)
    await look(teacher, `small${path.replaceAll('/', '-')}`)
  }
  // Chloe is in the middle of it.
  const student = await program.open('student3', { width: 320 })
  await student.go(`/activities/${quiz.id}`)
  await follow(student, 'Continue your attempt')
  await heading(student, 'Question 1')
  await look(student, 'small-attempt')
  await student.go(`${new URL(student.page.url()).pathname}/summary`)
  await look(student, 'small-summary')
})
