import { afterAll, beforeAll, expect, test } from 'vitest'
import { encrypt } from '../../server/core/secret.ts'
import { type AnswerRow, newRow, type PageType } from '../../shared/lesson.ts'
import { makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit, type Who } from './kit.ts'

let program: Program
/** A lesson with every kind of question, in the course of the demo data. */
let lesson: number
let sea: Record<string, number>
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/lesson.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  const make = makers(program.db, await readColumns(program.db))
  const { section_id } = await program.db.selectFrom('activities').select('section_id').where('type', '=', 'lesson').executeTakeFirstOrThrow()
  const settings = {
    shows_progress: true,
    shows_score: true,
    shows_menu: true,
    default_feedback: true,
    offers_retry: true,
    max_tries: 2,
    allows_review: true,
    allows_retakes: true,
    custom_scoring: true,
  }
  const activity = await make.lesson({ section_id, title: 'Life on a coral reef', intro: 'Read, answer, and see where it leads.' }, settings)
  lesson = activity.id
  await make.file({ attachable_type: 'activity', attachable_id: lesson, name: 'reef-map.docx', mime: 'application/msword' })
  sea = {}
  const page = async (type: PageType, title: string, body: string | null, answers: Partial<AnswerRow>[]) => {
    sea[title] = (await make.lessonPage({ activity_id: lesson, type, title, body, answers: answers.map(newRow) as never })).id
  }
  await page('content', 'What is a reef?', 'A reef is built by **tiny animals**.\n\n- They live together\n- They need warm, clear water', [
    { text: 'I am ready' },
    { text: 'Take me to the end', jump: 'end' },
  ])
  await page('choice', 'Who builds a reef?', 'Which of these build a coral reef?', [
    { text: 'Polyps', points: 2, feedback: 'Yes. Each polyp is as small as a pea.' },
    { text: 'Turtles', jump: 'this', feedback: 'Turtles only visit.' },
    { text: 'The tide', jump: 'this' },
  ])
  await page('matching', 'Who eats what?', 'Match each animal with its food.', [
    { id: 'right', points: 2 },
    { id: 'wrong', jump: 'next' },
    { id: 'p1', text: 'Parrotfish', match: 'Coral' },
    { id: 'p2', text: 'Turtle', match: 'Seagrass' },
  ])
  await page('content', 'Threats', 'Warm water makes corals **bleach**.', [{ text: 'Go on' }])
  await page('essay', 'Your turn', 'How would you protect a reef?', [{ points: 6 }])
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const heading = ({ page }: Visit, name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
const at = ({ page }: Visit, path: string) => page.waitForURL((url) => url.pathname + url.search + url.hash === path)
/** refused: what the server said no to just before, on purpose. */
const look = async (visit: Visit, name: string, ...refused: string[]) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual(refused.map((name) => `400: /api/lesson.${name}`))
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800 }],
  ['wide', { dark: true }],
]

test.each(both)('a student goes through a lesson: %s', long, async (name, window) => {
  const who: Who = name === 'phone' ? 'student1' : 'student2'
  const visit = await program.open(who, window)
  const { page } = visit

  await visit.go(`/activities/${lesson}`)
  await look(visit, `home-${name}`)
  await press(visit, 'Start the lesson')
  await at(visit, `/activities/${lesson}/lesson/play`)
  await heading(visit, 'What is a reef?')
  await page.getByText('Media: reef-map.docx').click()
  await page.getByRole('link', { name: 'Download reef-map.docx' }).waitFor()
  await look(visit, `play-content-${name}`)
  await press(visit, 'I am ready')

  await heading(visit, 'Who builds a reef?')
  // The focus is on the title, so a screen reader reads on from there.
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Who builds a reef?')
  await press(visit, 'Submit')
  await says(visit, 'Answer the question first.')
  await look(visit, `play-choice-${name}`, 'answer')
  await page.getByLabel('Turtles').check()
  await press(visit, 'Submit')
  await says(visit, 'That is not right.')
  await says(visit, 'Turtles only visit.')
  await look(visit, `play-wrong-${name}`)
  await press(visit, 'Try this question again')
  await page.getByLabel('Polyps').check()
  await press(visit, 'Submit')
  await says(visit, 'That is right.')
  await press(visit, 'Continue')

  await heading(visit, 'Who eats what?')
  await press(visit, 'What is a reef?')
  await press(visit, 'I am ready')
  await says(visit, 'You have used every try for this question.')
  await press(visit, 'Continue')
  await heading(visit, 'Who eats what?')
  await page.getByLabel('Parrotfish').selectOption('Coral')
  await press(visit, 'Submit')
  await says(visit, 'Choose an answer for every line.')
  await look(visit, `play-matching-${name}`, 'answer')
  await page.getByLabel('Turtle').selectOption('Seagrass')
  await press(visit, 'Submit')
  await says(visit, 'Parrotfish = Coral')
  await press(visit, 'Continue')

  await press(visit, 'Go on')
  await page.getByRole('button', { name: 'Threats' }).click()
  await says(visit, 'bleach')
  await press(visit, 'Go on')
  await heading(visit, 'Your turn')
  await page.getByLabel('Your answer').fill('Fewer boats.\n\nAnd cooler water.')
  await look(visit, `play-essay-${name}`)
  await press(visit, 'Submit')
  await says(visit, 'Your answer is saved. A teacher will read it.')
  await press(visit, 'Continue')
  await says(visit, 'You have reached the end of the lesson')
  await says(visit, 'Your score comes when a teacher has read your essay.')
  await look(visit, `play-end-${name}`)

  await page.getByRole('link', { name: 'Look back at your answers' }).click()
  await says(visit, 'waiting for a teacher')
  await look(visit, `attempt-${name}`)
  await page.goBack()
  // The lesson is over, so there is nothing to go on with.
  await at(visit, `/activities/${lesson}`)
  await page.getByRole('link', { name: 'Look back at attempt 1' }).waitFor()
  await look(visit, `home-after-${name}`)
})

test('the clock ends an attempt, and the end shows the score and what comes next', long, async () => {
  const make = makers(program.db, await readColumns(program.db))
  const { section_id } = await program.db.selectFrom('activities').select('section_id').where('id', '=', lesson).executeTakeFirstOrThrow()
  const { id } = await make.lesson({ section_id, title: 'Quick quiz' }, { default_feedback: true, allows_retakes: true, time_limit_minutes: 1, next_activity_id: lesson })
  const answers = [newRow({ text: 'Polyps', points: 1, jump: 'this' }), newRow({ text: 'Turtles' })]
  const first = await make.lessonPage({ activity_id: id, type: 'choice', title: 'Who builds?', body: 'Choose.', answers: answers as never })
  await make.lessonPage({ activity_id: id, type: 'content', title: 'More', body: 'Read on.', position: 1, answers: [newRow({ text: 'Go on' })] as never })
  const { id: user_id } = await program.db.selectFrom('users').select('id').where('email', '=', 'student3@noodle.test').executeTakeFirstOrThrow()
  const visit = await program.open('student3', { width: 390 })
  const expires_at = new Date(Date.now() + 8000)
  await program.db.insertInto('lesson_attempts').values({ activity_id: id, user_id, number: 1, started_at: new Date(), expires_at, lesson_page_id: first.id }).execute()

  await visit.go(`/activities/${id}/lesson/play`)
  await visit.page
    .getByRole('timer')
    .getByText(/^Time left: 0:0\d$/)
    .waitFor()
  await visit.page.getByLabel('Polyps').check()
  await press(visit, 'Submit')
  await says(visit, 'That is right.')
  await heading(visit, 'Your time is over')
  await says(visit, 'You earned 1 of 1 points.')
  await says(visit, 'Score: 100.00%')
  await look(visit, 'play-time-over')
  await press(visit, 'Take the lesson again')
  await heading(visit, 'Who builds?')
  await says(visit, /Time left: (1:00|0:5\d)/)
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher makes a lesson and sets it up: %s', long, async (name, window) => {
  const { section_id, course_id } = await program.db.selectFrom('activities').select(['section_id', 'course_id']).where('id', '=', lesson).executeTakeFirstOrThrow()
  const visit = await program.open('teacher', window)
  const { page } = visit
  const section = (title: string) =>
    page
      .getByRole('button', { name: title, exact: true })
      .or(page.locator('summary', { hasText: title }))
      .first()
      .click()
  await visit.go(`/courses/${course_id}/sections/${section_id}/activities/create/lesson`)
  await page.getByLabel('Name', { exact: true }).fill(`Tides ${name}`)
  await page.getByLabel('Linked media').setInputFiles({ name: 'tides.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') })
  await section('Time and access')
  await page.getByLabel('Ask for a password').check()
  await press(visit, 'Save and display')
  await says(visit, 'Type a password, or switch it off.')
  if (shots) await visit.shot(`${shots}/settings-${name}.png`)
  await page.getByLabel('Password', { exact: true }).fill('seaweed')
  await press(visit, 'Save and display')
  await says(visit, 'This lesson has no pages yet')
  await page.getByRole('link', { name: 'Add pages' }).waitFor()

  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await says(visit, 'Now: tides.pdf. A new file replaces it.')
  await section('Time and access')
  await says(visit, 'Leave blank to keep the password that is set.')
  expect(await page.getByLabel('Password', { exact: true }).inputValue()).toBe('')
  await page.getByLabel('Next activity').selectOption('Life on a coral reef')
  await press(visit, 'Save and display')
  await says(visit, 'This lesson has no pages yet')
  const saved = await program.db
    .selectFrom('lessons')
    .innerJoin('activities', 'activities.id', 'activity_id')
    .select(['password', 'next_activity_id'])
    .where('title', '=', `Tides ${name}`)
    .executeTakeFirstOrThrow()
  expect(saved).toEqual({ password: expect.any(String), next_activity_id: lesson })
  expect(saved.password).not.toContain('seaweed')
})

test.each(both)('a teacher builds pages: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/activities/${lesson}/lesson/pages`)
  await says(visit, 'leads to: End of the lesson')
  await page.getByLabel('Show page contents').click()
  await says(visit, 'They live together')
  await look(visit, `pages-${name}`)

  await press(visit, 'Add a page after Threats')
  await page.getByRole('menuitem', { name: 'Multiple choice' }).click()
  await at(visit, `/activities/${lesson}/lesson/pages/create?type=choice&after=${sea.Threats}`)
  await page.getByLabel('Page title').fill(`Heat ${name}`)
  await press(visit, 'Save page')
  await says(visit, 'Type the question.')
  await look(visit, `form-errors-${name}`)
  await page.getByLabel('Question', { exact: true }).fill('What happens in warm water?')
  await page.getByLabel('Answer 1').fill('Corals bleach')
  await page.getByLabel('Answer 3').fill('Nothing')
  await press(visit, 'Add answer')
  await page.getByLabel('Leads to').nth(2).selectOption('Threats')
  await look(visit, `form-${name}`)
  await press(visit, 'Save page')
  await page.waitForURL(/\/lesson\/pages#page-\d+$/)
  const list = page.locator('ol > li h3')
  await heading(visit, `Heat ${name}`)
  expect(await list.allTextContents()).toContain(`Heat ${name}`)
  await says(visit, 'leads to: Threats')
  await expect.poll(() => page.evaluate(() => document.querySelector(location.hash)!.getBoundingClientRect().top < innerHeight)).toBe(true)

  await press(visit, `Move Heat ${name} up`)
  await expect.poll(async () => (await list.allTextContents()).indexOf(`Heat ${name}`)).toBe(3)
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Move Heat ${name} up`)
  await page.getByRole('link', { name: `Edit Heat ${name}` }).click()
  // The empty answers in between are gone.
  await expect.poll(() => page.getByLabel(/^Answer \d$/).count()).toBe(2)
  await page.getByRole('link', { name: 'Cancel' }).click()
  await press(visit, `Delete Heat ${name}`)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await says(visit, 'Page deleted.')
  await expect.poll(() => list.allTextContents()).not.toContain(`Heat ${name}`)
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher reads reports and marks: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/activities/${lesson}`)
  await says(visit, /essays? (is|are) waiting for a mark/)
  await look(visit, `home-teacher-${name}`)
  await visit.page.getByRole('link', { name: 'Mark essays' }).last().click()
  await page
    .getByRole('button', { name: /^Mark the essay by/ })
    .first()
    .click()
  await page.getByLabel('Points out of 6').fill('9')
  await press(visit, 'Save mark')
  await says(visit, 'Use at most 6.')
  await look(visit, `essays-${name}`, 'markEssay')
  await page.getByLabel('Points out of 6').fill('4.5')
  await page.getByLabel('Comment').fill('Good. **How** do you cool the sea?')
  await press(visit, 'Save mark')
  await says(visit, 'Mark saved.')

  await visit.go(`/activities/${lesson}/lesson/reports`)
  await says(visit, 'Average score')
  await look(visit, `reports-${name}`)
  await press(visit, 'Questions in detail')
  await says(visit, '4 tries, 50.00% right')
  await look(visit, `questions-${name}`)
  const file = await page.request.get(new URL((await page.getByRole('link', { name: 'Export to CSV' }).getAttribute('href')) ?? '', program.url).href)
  expect([file.status(), file.headers()['content-type'], (await file.text()).includes('Turtles (')]).toEqual([200, expect.stringContaining('text/csv'), true])
  await press(visit, 'Overview')
  await page
    .getByRole('link', { name: /^Attempt by .*%/ })
    .first()
    .click()
  await says(visit, 'Comment from your teacher')
  await look(visit, `review-${name}`)
})

test('the password, several right answers, true or false, a number, starting over', long, async () => {
  const make = makers(program.db, await readColumns(program.db))
  const { section_id } = await program.db.selectFrom('activities').select('section_id').where('id', '=', lesson).executeTakeFirstOrThrow()
  const { id } = await make.lesson({ section_id, title: 'Locked reef' }, { default_feedback: true, password: encrypt('kelp'), allows_retakes: true })
  const page = async (position: number, type: PageType, title: string, answers: Partial<AnswerRow>[], more = {}) =>
    make.lessonPage({ activity_id: id, type, title, body: 'Think.', position, answers: answers.map(newRow) as never, ...more })
  await page(
    0,
    'choice',
    'Which live here?',
    [
      { text: 'Crabs', points: 1 },
      { text: 'Eels', points: 1 },
      { text: 'Camels', jump: 'this' },
    ],
    { allows_several: true },
  )
  await page(1, 'true_false', 'Coral is a rock', [
    { text: 'True', jump: 'this' },
    { text: 'False', points: 1 },
  ])
  await page(2, 'numeric', 'How many arms?', [{ text: '7:9', points: 1 }])
  await page(3, 'short_answer', 'Name a fish', [{ text: '*ray', points: 1 }])

  const visit = await program.open('student4', { width: 390, dark: true })
  await visit.go(`/activities/${id}`)
  await visit.page.getByLabel('This lesson needs a password').fill('sand')
  await press(visit, 'Start the lesson')
  await says(visit, 'That password is not right.')
  await look(visit, 'password', 'start')
  await visit.page.getByLabel('This lesson needs a password').fill('kelp')
  await press(visit, 'Start the lesson')

  await heading(visit, 'Which live here?')
  await visit.page.getByLabel('Crabs').check()
  await visit.page.getByLabel('Eels').check()
  await look(visit, 'play-several')
  await press(visit, 'Submit')
  await says(visit, 'That is right.')
  await press(visit, 'Continue')
  await heading(visit, 'Coral is a rock')
  await visit.go(`/activities/${id}`)
  await press(visit, 'No, go to the first page')
  await heading(visit, 'Which live here?')
  await says(visit, 'You have used every try for this question.')
  await press(visit, 'Continue')

  await visit.page.getByLabel('False').check()
  await press(visit, 'Submit')
  await press(visit, 'Continue')
  await heading(visit, 'How many arms?')
  await visit.page.getByLabel('Your answer').fill('8')
  await press(visit, 'Submit')
  await says(visit, 'That is right.')
  await press(visit, 'Continue')
  await visit.page.getByLabel('Your answer').fill('Manta Ray')
  await press(visit, 'Submit')
  await says(visit, 'That is right.')
  await press(visit, 'Continue')
  await says(visit, 'Score: 100.00%')
  await look(visit, 'play-end-locked')
  // With a password, taking it again starts at the page of the activity.
  await press(visit, 'Take the lesson again')
  await visit.page.getByLabel('This lesson needs a password').waitFor()

  const teacher = await program.open('teacher', { width: 390, dark: true })
  await teacher.go(`/activities/${id}`)
  await press(teacher, 'Preview')
  await heading(teacher, 'Which live here?')
  await says(teacher, 'Preview')
  await look(teacher, 'play-preview')
})
