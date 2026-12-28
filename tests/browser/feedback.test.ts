import { afterAll, beforeAll, expect, test } from 'vitest'
import { makers, readColumns } from '../kit/make.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
let make: ReturnType<typeof makers>
let section: { id: number; course_id: number }
/** For looking at the pages, light and dark: SHOTS=folder npx vitest run tests/browser/feedback.test.ts */
const shots = process.env.SHOTS

beforeAll(async () => {
  program = await startProgram()
  make = makers(program.db, await readColumns(program.db))
  const place = await program.db.selectFrom('activities').select(['section_id', 'course_id']).where('title', '=', 'How is the course going?').executeTakeFirstOrThrow()
  section = { id: place.section_id, course_id: place.course_id }
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 90_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const follow = ({ page }: Visit, name: string) => page.getByRole('link', { name, exact: true }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const at = ({ page }: Visit, path: string) => page.waitForURL((url) => url.pathname + url.search === path)
const agree = ({ page }: Visit, name = 'Delete') => page.getByRole('alertdialog').getByRole('button', { name }).click()
const focused = ({ page }: Visit) => page.evaluate(() => document.activeElement?.id ?? '')
/** On a phone some of the tabs are in the menu "More". */
const tab = async (visit: Visit, name: string) => {
  const { page } = visit
  const link = page.getByRole('navigation', { name: 'Activity' }).getByRole('link', { name, exact: true })
  if (await link.isVisible()) return link.click()
  await press(visit, 'More')
  await page.getByRole('menuitem', { name, exact: true }).click()
}
/** refused: what the server said no to just before, on purpose. */
const look = async (visit: Visit, name: string, ...refused: string[]) => {
  if (shots) {
    for (let i = 0; i < 2; i++) {
      const dark = await visit.page.evaluate(() => document.documentElement.classList.toggle('dark'))
      await visit.shot(`${shots}/${name}-${dark ? 'dark' : 'light'}.png`)
    }
  }
  expect(await visit.problems()).toEqual(refused.map((name) => `400: /api/feedback.${name}`))
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800, dark: true }],
  ['wide', {}],
]

const paces = ['Too slow', 'Just right', 'Too fast'].map((text, i) => ({ id: `p${i}`, text, value: 2 * i + 1 }))
const sights = ['The rings of Saturn', 'The Moon', 'A shooting star'].map((text, i) => ({ id: `s${i}`, text }))

/** Names are recorded. Two pages, with every kind of question. */
async function trip(title: string, settings: object = {}, values: object = {}) {
  const { id } = await make.feedback(
    { section_id: section.id, title, intro: 'About our evening at the observatory.', ...values },
    { is_anonymous: false, shows_analysis: true, completion_message: 'Thank you. **See you** next week.', ...settings },
  )
  const add = async (type: string, prompt: string, options: object | null = null, rest: object = {}) =>
    (await make.feedbackItem({ activity_id: id, type, prompt, options, ...rest } as never)).id
  const pace = await add('rated', 'How was the **pace** of the evening?', { style: 'radio', horizontal: true, choices: paces }, { is_required: true, label: 'Pace' })
  const seen = await add('choice', 'What did you see?', { style: 'checkbox', choices: sights })
  await add('page_break', '')
  await add('label', 'Nearly done. These last ones are about **you**.')
  const age = await add('numeric', 'How many nights did you watch the sky this year?', { min: 0, max: 366 }, { is_required: true })
  const best = await add('choice', 'What do you want to see next?', { style: 'dropdown', choices: sights })
  const word = await add('short_text', 'The evening in one word', { max_length: 30 })
  const more = await add('long_text', 'What should we do differently next time?')
  await add('information', 'You answer for', { shows: 'course' })
  return { id, pace, seen, age, best, word, more }
}

test.each(both)('a student answers: %s', long, async (name, window) => {
  const { id } = await trip(`How was the evening? ${name}`)
  const visit = await program.open('student1', window)
  const { page } = visit
  await visit.go(`/activities/${id}`)
  await says(visit, 'Your name is recorded and shown with your answers.')
  await look(visit, `home-${name}`)
  await follow(visit, 'Answer the questions')
  await at(visit, `/activities/${id}/feedback/answer`)

  await says(visit, 'Page 1 of 2')
  await press(visit, 'Next page')
  await says(visit, 'Answer this question.')
  await look(visit, `answer-1-${name}`)
  await page.getByLabel('(3) Just right').check()
  await page.getByLabel('The Moon').check()
  await page.getByLabel('A shooting star').check()
  await press(visit, 'Next page')

  await says(visit, 'Page 2 of 2')
  // A screen reader reads on from the top of the new page.
  expect(await page.evaluate(() => document.activeElement?.contains(document.querySelector('[role=progressbar]')))).toBe(true)
  await press(visit, 'Previous page')
  expect(await page.getByLabel('(3) Just right').isChecked()).toBe(true)
  await press(visit, 'Next page')
  const nights = page.getByRole('group', { name: /How many nights/ }).getByRole('textbox')
  await nights.fill('400')
  await press(visit, 'Submit your answers')
  await says(visit, 'That is over the limit of 366.')
  await look(visit, `answer-2-${name}`)
  // Back one page the message of the other one is gone, also after something is changed.
  await press(visit, 'Previous page')
  await page.getByLabel('The Moon').uncheck()
  await page.getByLabel('The Moon').check()
  expect(await page.getByText('That is over the limit of 366.').count()).toBe(0)
  await press(visit, 'Next page')
  await nights.fill('12')
  await page.getByRole('group', { name: 'What do you want to see next?' }).getByRole('combobox').selectOption('A shooting star')
  await page.getByRole('group', { name: 'What should we do differently' }).getByRole('textbox').fill('Bring hot chocolate.\nAnd a map.')
  await press(visit, 'Submit your answers')
  await says(visit, 'Your answers were sent.')
  await says(visit, 'See you')
  await look(visit, `sent-${name}`)

  await follow(visit, 'See the results')
  await says(visit, '1 answer, average 3.00')
  expect(await page.getByRole('link', { name: 'Export to CSV' }).count()).toBe(0)
  await look(visit, `results-${name}`)
  // Once is enough, so the form leads back.
  await visit.go(`/activities/${id}/feedback/answer`)
  await at(visit, `/activities/${id}`)
  await says(visit, 'You have answered these questions.')
  await look(visit, `home-after-${name}`)
})

test('what was written stays when the teacher changes the survey meanwhile', long, async () => {
  const { id, pace, word } = await trip('Changed meanwhile', { is_anonymous: true })
  const visit = await program.open('student2', { width: 390 })
  const { page } = visit
  await visit.go(`/activities/${id}/feedback/answer`)
  await says(visit, 'Answers are anonymous. Nobody sees who wrote them.')
  await page.getByLabel('(1) Too slow').check()
  await press(visit, 'Next page')
  await page
    .getByRole('group', { name: /How many nights/ })
    .getByRole('textbox')
    .fill('3')
  await page.getByRole('group', { name: 'The evening in one word' }).getByRole('textbox').fill('Cold')

  await program.db.updateTable('feedbacks').set({ is_anonymous: false }).where('activity_id', '=', id).execute()
  await press(visit, 'Submit your answers')
  await says(visit, 'Your teacher changed whether names are recorded.')
  await says(visit, 'Your name is recorded and shown with your answers.')
  await look(visit, 'promise-changed', 'send')

  // A question on the first page got other options, and one must be answered now.
  const choices = JSON.stringify({ style: 'radio', choices: paces.slice(1) })
  await program.db.updateTable('feedback_items').set({ options: choices }).where('id', '=', pace).execute()
  await press(visit, 'Submit your answers')
  await says(visit, 'Page 1 of 2')
  await says(visit, 'Choose one of the options.')
  expect(await page.getByLabel('(1) Too slow').count()).toBe(0)
  await look(visit, 'question-changed', 'send')
  await page.getByLabel('(5) Too fast').check()
  await press(visit, 'Next page')
  expect(await page.getByRole('group', { name: 'The evening in one word' }).getByRole('textbox').inputValue()).toBe('Cold')
  await press(visit, 'Submit your answers')
  await says(visit, 'Your answers were sent.')
  const stored = await program.db
    .selectFrom('feedback_answers')
    .select(['feedback_item_id', 'value'])
    .where('feedback_item_id', 'in', [pace, word])
    .orderBy('feedback_item_id')
    .execute()
  expect(stored.map(({ value }) => value)).toEqual([['p2'], 'Cold'])
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher makes a survey: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const title = `New survey ${name}`
  await visit.go(`/courses/${section.course_id}/sections/${section.id}/activities/create/feedback`)
  await page.getByLabel('Name', { exact: true }).fill(title)
  await page.getByLabel('Record user names').selectOption('Names are recorded and shown with the answers')
  await page.locator('summary', { hasText: 'After submission' }).click()
  await page.getByLabel('Link for the Continue button').fill('example.com')
  await press(visit, 'Save and display')
  await says(visit, 'Enter an address that starts with http:// or https://.')
  if (shots) await visit.shot(`${shots}/settings-${name}.png`)
  expect(await visit.problems()).toEqual(['400: /api/content.create'])
  await page.getByLabel('Link for the Continue button').fill('https://example.com/next')
  await press(visit, 'Save and display')
  await says(visit, 'There are no questions yet')
  const { id } = await program.db.selectFrom('activities').select('id').where('title', '=', title).executeTakeFirstOrThrow()
  const settings = await program.db.selectFrom('feedbacks').select(['is_anonymous', 'next_url']).where('activity_id', '=', id).executeTakeFirst()
  expect(settings).toEqual({ is_anonymous: false, next_url: 'https://example.com/next' })
  await look(visit, `home-empty-${name}`)

  await follow(visit, 'Edit questions')
  await says(visit, 'No questions yet')
  await look(visit, `questions-empty-${name}`)
  const add = async (type: string) => {
    await press(visit, 'Add question')
    await page.getByRole('menuitem', { name: type, exact: true }).click()
  }
  const question = page.getByLabel('Question', { exact: true })
  await add('Page break')
  await says(visit, 'Add a question before the page break.')
  await look(visit, `break-refused-${name}`, 'addPageBreak')

  await add('Multiple choice (rated)')
  await expect.poll(() => question.evaluate((field) => field === document.activeElement)).toBe(true)
  await press(visit, 'Save')
  await says(visit, 'Write the question.')
  await says(visit, 'Write this option or remove it.')
  await look(visit, `form-errors-${name}`)
  await question.fill('How was the pace?')
  await page.getByLabel('Option 1', { exact: true }).fill('Too slow')
  await press(visit, 'Remove option 3')
  expect(await focused(visit)).toBe('add-option')
  await press(visit, 'Add option')
  await page.keyboard.type('Too fast')
  expect(await page.getByLabel('Option 3', { exact: true }).inputValue()).toBe('Too fast')
  await page.getByLabel('Option 2', { exact: true }).fill('Just right')
  await page.getByRole('checkbox', { name: 'Required' }).check()
  await look(visit, `form-${name}`)
  await press(visit, 'Save')
  await says(visit, 'Saved.')
  await says(visit, '(3) Too fast')
  expect(await focused(visit)).toBe('add-question')

  await add('Page break')
  await says(visit, 'Page break added.')
  await add('Longer text answer')
  await question.fill('What should change?')
  await page.getByLabel('Label (optional)').fill('Change')
  await press(visit, 'Save')
  await says(visit, '(Change)')
  await add('Information')
  await page.getByLabel('Information to show').selectOption('Course category')
  await press(visit, 'Save')
  await page.getByRole('button', { name: 'Delete item 4' }).waitFor()
  await look(visit, `questions-${name}`)

  await press(visit, 'Move item 3 up')
  await says(visit, 'Moved to place 2 of 4.')
  await expect.poll(() => focused(visit)).toMatch(/^move-\d+--1$/)
  await press(visit, 'Edit item 2')
  await question.fill('What would you change?')
  await press(visit, 'Save')
  await says(visit, 'What would you change?')
  expect(await focused(visit)).toMatch(/^edit-\d+$/)
  await press(visit, 'Delete item 4')
  await agree(visit)
  await says(visit, 'Deleted.')
  await expect.poll(() => page.getByRole('button', { name: /^Delete item/ }).count()).toBe(3)

  await tab(visit, 'Templates')
  await says(visit, 'No templates yet')
  await press(visit, 'Save as template')
  await says(visit, 'Enter a name.')
  await page.getByRole('textbox', { name: 'Name' }).fill(`After an evening, ${name}`)
  await press(visit, 'Save as template')
  await says(visit, 'Template saved.')
  await page.getByRole('cell', { name: 'This course' }).waitFor()
  await look(visit, `templates-${name}`)
  await press(visit, `Replace the questions here with After an evening, ${name}`)
  await agree(visit, 'Replace')
  await at(visit, `/activities/${id}/feedback/questions`)
  await says(visit, `Questions added from "After an evening, ${name}".`)
  expect(await page.getByRole('button', { name: /^Delete item/ }).count()).toBe(3)

  await follow(visit, 'Preview questions')
  await page.getByRole('heading', { name: 'Preview' }).waitFor()
  await page.getByLabel('(2) Just right').check()
  await look(visit, `preview-${name}`)
  await visit.go(`/activities/${id}/feedback/templates`)
  await press(visit, `Delete After an evening, ${name}`)
  await agree(visit)
  await says(visit, 'No templates yet')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher reads the answers: %s', long, async (name, window) => {
  const { id, pace, seen, age, best, word, more } = await trip(`Read by a teacher ${name}`, {}, { group_mode: 'visible' })
  const people = await program.db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('email', 'in', ['student1@noodle.test', 'student2@noodle.test', 'student4@noodle.test'])
    .orderBy('email')
    .execute()
  const given: Record<number, unknown>[] = [
    { [pace]: ['p1'], [seen]: ['s0', 's1'], [age]: 12, [best]: ['s2'], [word]: 'Cold', [more]: 'Bring hot chocolate.\nAnd a map.' },
    { [pace]: ['p2'], [seen]: ['s1'], [age]: 3.5, [best]: null, [word]: 'Wow', [more]: 'Nothing! '.repeat(30).trim() },
    { [pace]: ['p1'], [seen]: null, [age]: 0, [best]: ['s1'], [word]: null, [more]: null },
  ]
  for (const [i, person] of people.entries()) {
    const response = await make.feedbackResponse({ activity_id: id, user_id: person.id, number: 4000 + i })
    await make.feedbackRespondent({ activity_id: id, user_id: person.id })
    for (const [item, value] of Object.entries(given[i]!)) {
      await make.feedbackAnswer({ feedback_response_id: response.id, feedback_item_id: Number(item), value: value as never })
    }
  }
  const visit = await program.open('teacher', window)
  const { page } = visit

  await visit.go(`/activities/${id}`)
  await page.getByText('Submitted answers').waitFor()
  await look(visit, `home-teacher-${name}`)
  await tab(visit, 'Analysis')
  await says(visit, '3 answers, average 3.67')
  await says(visit, 'People could pick more than one')
  await look(visit, `analysis-${name}`)
  await page.getByLabel('Group').selectOption('Team Comet')
  await says(visit, '2 answers, average 4.00')
  const file = await page.request.get(new URL((await page.getByRole('link', { name: 'Export to CSV' }).getAttribute('href')) ?? '', program.url).href)
  expect([file.status(), (await file.text()).split('\n')[0]]).toEqual([200, expect.stringContaining('Name,Date,Pace,"What did you see?"')])

  await tab(visit, 'Responses')
  await page.getByRole('columnheader', { name: 'Pace' }).waitFor()
  await look(visit, `responses-${name}`)
  await press(visit, 'Not answered yet')
  await page.getByRole('heading', { name: 'Not answered yet' }).waitFor()
  await look(visit, `waiting-${name}`)
  await press(visit, 'Responses')
  await follow(visit, people[1]!.name)
  await page.getByRole('heading', { name: people[1]!.name }).waitFor()
  await look(visit, `response-${name}`)
  await follow(visit, 'Previous response')
  await page.getByRole('heading', { name: people[0]!.name }).waitFor()
  await says(visit, 'And a map.')
  expect(await page.getByRole('button', { name: 'Previous response' }).isDisabled()).toBe(true)
  await press(visit, 'Delete')
  await says(visit, 'Delete this response? You cannot get it back.')
  await agree(visit)
  await at(visit, `/activities/${id}/feedback/responses`)
  await says(visit, 'Response deleted.')
  await expect.poll(() => page.getByRole('link', { name: people[0]!.name, exact: true }).count()).toBe(0)
  expect(await visit.problems()).toEqual([])
})

test('nothing in an anonymous survey says who answered', long, async () => {
  const { id } = await program.db.selectFrom('activities').select('id').where('title', '=', 'How is the course going?').executeTakeFirstOrThrow()
  const visit = await program.open('teacher', { width: 390, dark: true })
  const { page } = visit
  await visit.go(`/activities/${id}/feedback/questions`)
  await says(visit, 'People have already answered.')
  // An option that somebody picked cannot go.
  await press(visit, 'Edit item 1')
  await press(visit, 'Remove option 2')
  await says(visit, 'People have picked this option, so it has to stay.')
  await look(visit, 'questions-answered')

  // Who has not answered is not asked of an anonymous survey, whatever the address says.
  await visit.go(`/activities/${id}/feedback/responses?waiting=1`)
  await page.getByRole('cell', { name: 'Not shown' }).first().waitFor({ timeout: 15_000 })
  await visit.go(`/activities/${id}/feedback/responses`)
  await page.getByRole('cell', { name: 'Not shown' }).first().waitFor()
  expect(await page.getByRole('button', { name: 'Not answered yet' }).count()).toBe(0)
  await look(visit, 'responses-anonymous')
  await follow(visit, 'Anonymous entry (2)')
  await page.getByRole('heading', { name: 'Anonymous entry (2)' }).waitFor()
  await press(visit, 'Delete')
  await says(visit, 'Whoever wrote it cannot answer again')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  await look(visit, 'response-anonymous')
})
