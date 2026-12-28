import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Context } from '../../server/core/context.ts'
import { add } from '../../server/modules/questions/bank.ts'
import { choosableTypes, questionTypes } from '../../shared/questions.ts'
import { makers, readColumns } from '../kit/make.ts'
import { type FormName, formNames, forms, versionOf } from '../questions/scene.ts'
import { type Look, type Program, startProgram, type Visit } from './kit.ts'

let program: Program
/** The first course of the demo data. A question of every type is in its bank. */
const course = 1
let made: Record<string, number>
/** For looking at the pages: SHOTS=folder npx vitest run tests/browser/questions.test.ts */
const shots = process.env.SHOTS

const hints = [{ text: 'Think of the *Seine*.', clear: false, count: false }]

beforeAll(async () => {
  program = await startProgram()
  const make = makers(program.db, await readColumns(program.db))
  const { id: teacher } = await program.db.selectFrom('users').select('id').where('email', '=', 'teacher@noodle.test').executeTakeFirstOrThrow()
  const { id: top } = await program.db.selectFrom('question_categories').select('id').where('course_id', '=', course).executeTakeFirstOrThrow()
  const { id: category_id } = await make.questionCategory({ course_id: course, parent_id: top, name: 'Every type', info: 'One question of **each** type.' })
  const names = formNames.map((name) => `Try ${name}`)
  const questions = formNames.map((name) => ({
    category_id,
    tags: ['practice', name.split(' ')[0] as string],
    version: versionOf(forms[name][0], { ...forms[name][1], ...(name === 'short answer' ? { hints } : {}), name: `Try ${name}` }),
  }))
  const ids = await add({ db: program.db } as Context, questions, teacher)
  made = Object.fromEntries(names.map((name, index) => [name.slice(4), ids[index] as number]))
}, 180_000)
afterAll(() => program?.stop())

const long = { timeout: 180_000 }
const press = ({ page }: Visit, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const choose = async (visit: Visit, menu: string, item: string) => {
  await press(visit, menu)
  await visit.page.getByRole('menuitem', { name: item }).click()
}
const agree = ({ page }: Visit, name: string) => page.getByRole('alertdialog').getByRole('button', { name }).click()
const says = ({ page }: Visit, text: string | RegExp) => page.getByText(text).first().waitFor()
const heading = ({ page }: Visit, name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
/** refused: what the server said no to just before, on purpose. */
const look = async (visit: Visit, name: string, ...refused: string[]) => {
  if (shots) await visit.shot(`${shots}/${name}.png`)
  expect(await visit.problems()).toEqual(refused.map((name) => `400: /api/questions.${name}`))
}
const both: [string, Look][] = [
  ['phone', { width: 390, height: 800 }],
  ['wide', { dark: true }],
]
const newQuiz = async (title: string) => {
  const make = makers(program.db, await readColumns(program.db))
  return make.quiz({ course_id: course, title, is_visible: false }, { questions_per_page: 0 })
}

test.each(both)('a teacher uses the question bank: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course}/questions`)
  await heading(visit, 'Question bank')
  await look(visit, `bank-${name}`)
  await expect.poll(() => page.getByText('v1', { exact: true }).filter({ visible: true }).count()).toBeGreaterThan(0)

  await press(visit, 'Add condition')
  await page.getByRole('menuitem', { name: 'Type' }).click()
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('SELECT')
  await page.getByLabel('Type', { exact: true }).selectOption('Matching')
  await press(visit, 'Apply filters')
  await says(visit, 'Type: Matching')
  await expect.poll(() => page.getByRole('row').count()).toBe(2)
  await look(visit, `bank-filter-${name}`)

  await choose(visit, 'Actions for Try matching', 'Manage tags')
  await page.getByRole('dialog').getByLabel('Tags', { exact: true }).fill(`Pets ${name}, pr`)
  await press(visit, 'Add tag practice')
  await look(visit, `bank-tags-${name}`)
  await press(visit, 'Save changes')
  await says(visit, 'Tags saved.')
  await expect.poll(() => page.getByRole('row').getByText(`pets ${name}`, { exact: true }).count()).toBe(1)

  await choose(visit, 'Actions for Try matching', 'Duplicate')
  await says(visit, 'Question duplicated.')
  await expect.poll(() => page.getByRole('row').count()).toBe(3)
  const copy = page.getByRole('row', { name: /copy/ })
  await copy
    .getByLabel(/^Status of/)
    .filter({ visible: true })
    .selectOption('Draft')
  await says(visit, 'Question is a draft. Quizzes that have it keep it.')
  await copy.getByLabel(/^Select/).check()
  await page.getByLabel('Move to').selectOption({ index: 1 })
  await look(visit, `bank-selected-${name}`)
  await press(visit, 'Move')
  await says(visit, 'moved')
  await copy.getByLabel(/^Select/).check()
  await press(visit, 'Delete')
  await agree(visit, 'Delete')
  await says(visit, '1 question deleted. Quizzes that use it keep it.')
  await expect.poll(() => page.getByRole('row').count()).toBe(2)

  await choose(visit, 'Actions for Try matching', 'History')
  await says(visit, 'Version 1')
  await look(visit, `bank-history-${name}`)
  await page.keyboard.press('Escape')
  await press(visit, 'Remove filter Type')
  await expect.poll(() => page.getByRole('row').count()).toBeGreaterThan(5)
  await visit.go(`/courses/${course}/questions?search=nothing+like+this`)
  await says(visit, 'No questions match')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher sorts the categories: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const title = `Week ${name}`
  await visit.go(`/courses/${course}/questions/categories`)
  await press(visit, 'Add category')
  await says(visit, 'Enter a name.')
  await page.getByLabel('Parent category').selectOption({ index: 1 })
  await page.getByLabel('Name', { exact: true }).fill(title)
  await press(visit, 'Add category')
  await says(visit, 'Category added.')
  await expect.poll(() => page.getByLabel('Name', { exact: true }).inputValue()).toBe('')

  await press(visit, `Edit ${title}`)
  await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLInputElement).value)).toBe(title)
  await page.getByLabel('Category information').fill('For the first week.')
  await look(visit, `categories-${name}`)
  await press(visit, 'Save changes')
  await says(visit, 'Category saved.')
  await says(visit, 'For the first week.')
  await press(visit, `Move ${title} up`)
  await says(visit, `${title} moved.`)
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Move ${title} up`)

  await press(visit, `Delete ${title}`)
  await press(visit, 'Move questions and delete')
  await says(visit, 'Choose where its questions go.')
  await look(visit, `categories-delete-${name}`)
  await page.getByLabel('Move questions to').selectOption({ index: 1 })
  await press(visit, 'Move questions and delete')
  await says(visit, 'Category deleted.')
  await expect.poll(() => page.getByRole('button', { name: `Edit ${title}` }).count()).toBe(0)
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher imports and exports: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const pick = (text: string) => page.locator('input[type=file]').setInputFiles({ name: 'questions.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await visit.go(`/courses/${course}/questions/import`)
  await look(visit, `import-${name}`)
  await press(visit, 'Import')
  await says(visit, 'Choose a file.')
  await pick('::Broken:: Two and two? {=4 ~%7%5}\n\n::Good:: Is water wet? {T}')
  await says(visit, 'questions.txt')
  await press(visit, 'Import')
  await says(visit, 'Nothing was imported:')
  await look(visit, `import-wrong-${name}`)
  await press(visit, 'Try again')
  await pick('::Good:: Is water wet? {T}\n\n::Better:: Two and two? {=4 =four}')
  await says(visit, 'questions.txt')
  await press(visit, 'Import')
  await says(visit, '2 questions imported.')
  await look(visit, `import-done-${name}`)
  await page.getByRole('link', { name: 'Continue' }).click()
  await page.getByRole('link', { name: 'Better' }).first().waitFor()

  await visit.go(`/courses/${course}/questions/export`)
  await look(visit, `export-${name}`)
  const [file] = await Promise.all([page.waitForEvent('download'), press(visit, 'Export questions to file')])
  expect(file.suggestedFilename()).toMatch(/^questions-.+\.xml$/)
  expect(readFileSync(await file.path(), 'utf8')).toContain('Try matching')
  await says(visit, 'was left out, because this format has no such type.')
  await look(visit, `export-done-${name}`)
})

test.each(both)('a teacher writes a question: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  await visit.go(`/courses/${course}/questions`)
  await press(visit, 'Create a new question')
  await page.getByRole('dialog').getByLabel('Short answer').check()
  await look(visit, `chooser-${name}`)
  await press(visit, 'Add')
  await heading(visit, 'New question')
  await press(visit, 'Save changes')
  await says(visit, 'Give the question a name. Only staff see it.')
  await look(visit, `editor-errors-${name}`)
  await page.getByLabel('Question name').fill(`Capital ${name}`)
  await page.getByLabel('Question text').fill('What is the capital of **France**?')
  await page.getByRole('textbox', { name: 'Answer 1' }).fill('Paris')
  await page.getByLabel('Grade', { exact: true }).first().selectOption('100%')
  await press(visit, 'Blanks for 3 more answers')
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('answers-3')
  await press(visit, 'Save changes and continue editing')
  await heading(visit, 'Edit question')
  await says(visit, 'version 1')
  // The empty answers are gone.
  await expect.poll(() => page.getByRole('textbox', { name: /^Answer \d$/ }).count()).toBeLessThan(6)
  await page.getByLabel('Question name').fill(`Capital city ${name}`)
  await press(visit, 'Save changes and continue editing')
  await says(visit, 'version 2')
  await press(visit, 'Save changes')
  await heading(visit, 'Question bank')
  await page.getByRole('link', { name: `Capital city ${name}` }).waitFor()
  expect(await visit.problems()).toEqual([])
})

test.each(both)('the editor of every type: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  for (const type of choosableTypes) {
    await visit.go(`/courses/${course}/questions/create?type=${type}`)
    await says(visit, questionTypes[type].label)
    if (await visit.page.getByRole('button', { name: 'Expand all' }).count()) await visit.page.getByRole('button', { name: 'Expand all' }).first().click()
    await look(visit, `new-${type}-${name}`)
  }
  await visit.go(`/courses/${course}/questions/${made.calculated}/edit`)
  await visit.page.getByLabel('Question text').fill('What is {a} + {b} + {c}?')
  await press(visit, 'Find the numbers in the text and formulas')
  await visit.page.getByLabel('{c}, lowest').fill('2')
  await look(visit, `edit-calculated-${name}`)
})

test.each(both)('a preview of every type: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const result: Partial<Record<FormName, string | RegExp>> = {
    description: 'This text has no answer and no mark.',
    essay: /^A person marks this question\.$/,
    'essay with files': /^A person marks this question\.$/,
    // A preview takes no files, so it stays without an answer.
    'essay of files only': 'Mark 0 out of 1',
  }
  for (const type of formNames) {
    await visit.go(`/courses/${course}/questions/${made[type]}/preview`)
    await heading(visit, `Preview: Try ${type}`)
    if (type === 'essay' || type === 'essay with files') await page.getByLabel('Write your answer.').fill('Because the Earth is **tilted**.')
    if (!result[type]) await press(visit, 'Fill in right answers')
    if (type === 'ordering') {
      await expect.poll(() => page.locator('ol > li').filter({ hasText: 'First' }).textContent()).toContain('1')
      await press(visit, 'Move down: First')
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Move down: First')
      await press(visit, 'Move up: First')
    }
    if (type === 'embedded answers') await expect.poll(() => page.getByLabel('Gap 1').inputValue()).toBe('Paris')
    await look(visit, `preview-${type.replaceAll(' ', '-')}-${name}`)
    await press(visit, 'Submit and finish')
    await says(visit, result[type] ?? /^Mark (\d+) out of \1$/)
    await look(visit, `result-${type.replaceAll(' ', '-')}-${name}`)
  }
})

test('a preview with hints keeps what was typed', long, async () => {
  const visit = await program.open('teacher', { width: 390 })
  const { page } = visit
  await visit.go(`/courses/${course}/questions/${made['short answer']}/preview`)
  await page.getByText('Preview options').click()
  await page.getByLabel('How questions behave').selectOption('Interactive with multiple tries')
  await press(visit, 'Check')
  await says(visit, 'Answer the question before you check it.')
  await look(visit, 'preview-check', 'previewCheck')
  const answer = page.getByLabel('Type a short answer.')
  await answer.fill('Rome')
  await press(visit, 'Check')
  await says(visit, 'Last check: Incorrect')
  await says(visit, 'Think of the')
  await look(visit, 'preview-hint')
  await press(visit, 'Try again')
  await expect.poll(() => answer.isEditable()).toBe(true)
  expect(await answer.inputValue()).toBe('Rome')
  await answer.fill('Paris')
  await press(visit, 'Check')
  await says(visit, /^Mark 0\.\d+ out of 1$/)
  await page.getByLabel('Marked out of').fill('10')
  await says(visit, /^Mark \d\.?\d* out of 10$/)
  await press(visit, 'Start again')
  await expect.poll(() => answer.inputValue()).toBe('')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher fills a quiz: %s', long, async (name, window) => {
  const quiz = await newQuiz(`Reef quiz ${name}`)
  const visit = await program.open('teacher', window)
  const { page } = visit
  const slots = () => page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Actions for/ }) })
  await visit.go(`/activities/${quiz.id}/questions`)
  await says(visit, 'No questions yet')
  await look(visit, `quiz-empty-${name}`)

  await choose(visit, 'Add at the end', 'from question bank')
  await press(visit, 'Add selected questions to the quiz')
  await says(visit, 'Tick at least one question.')
  await page.getByRole('dialog').getByRole('searchbox').fill('Try')
  for (const type of ['matching', 'short answer', 'description', 'numerical']) await page.getByRole('checkbox', { name: new RegExp(`^Try ${type}`) }).check()
  await look(visit, `quiz-bank-${name}`)
  await press(visit, 'Add selected questions to the quiz')
  await says(visit, '4 questions added.')
  await expect.poll(() => slots().count()).toBe(4)

  await choose(visit, 'Add at the end', 'a random question')
  await page.getByRole('dialog').getByLabel('practice').check()
  await says(visit, /\d+ ready questions are left to draw\./)
  await page.getByLabel('Number of random questions').fill('99')
  await press(visit, 'Add random question')
  await page.getByRole('dialog').locator('.text-error, [role=alert]').first().waitFor()
  await look(visit, `quiz-random-${name}`, 'contents.addRandom')
  await page.getByLabel('Number of random questions').fill('2')
  await press(visit, 'Add random question')
  await says(visit, '2 questions added.')
  await expect.poll(() => slots().count()).toBe(6)

  const mark = page.getByLabel('Mark for question 2')
  await mark.fill('-1')
  await mark.press('Enter')
  await says(visit, 'Enter 0 or more.')
  await mark.fill('2.5')
  await mark.press('Tab')
  await says(visit, 'Mark saved. It counts for new attempts.')
  await says(visit, 'Total of marks: 6.50')

  const names = () => slots().locator('.font-medium').allTextContents()
  const second = (await names())[1] as string
  await press(visit, 'Move question 2 up')
  await says(visit, 'Question is now number 1 of 6, on page 1.')
  await expect.poll(async () => (await names())[0]).toBe(second)
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toMatch(/^move-\d+--1$/)
  await press(visit, 'Add page break above question 3')
  await says(visit, 'is on page 2.')
  await heading(visit, 'Page 2')
  await choose(visit, 'Add at the end', 'a new section heading above page 2')
  await says(visit, 'Section added. Give it a name.')
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Section heading')
  await page.keyboard.type('Deep water')
  await page.keyboard.press('Enter')
  await says(visit, 'Section heading saved.')
  // The name it came with was typed over.
  expect(await page.getByLabel('Section heading').last().inputValue()).toBe('Deep water')
  await page.getByLabel('Shuffle').last().check()
  await says(visit, 'The questions of this section are mixed in each attempt.')
  await page.getByLabel('Version of question 1').selectOption('v1 (latest)')
  await says(visit, 'This quiz now uses version 1.')
  await look(visit, `quiz-full-${name}`)

  if (name === 'wide') {
    const from = page.getByRole('button', { name: 'Move question 1', exact: true })
    const [start, end] = [await from.boundingBox(), await page.getByRole('button', { name: 'Move question 4', exact: true }).boundingBox()]
    if (!start || !end) throw new Error('No handles')
    await page.mouse.move(start.x + 10, start.y + 10)
    await page.mouse.down()
    await page.mouse.move(end.x + 10, end.y - 20, { steps: 10 })
    await page.mouse.move(end.x + 10, end.y + 14, { steps: 10 })
    await page.mouse.up()
    await says(visit, /Question is now number [3-6] of 6, on page 2\./)
    await expect.poll(async () => (await names()).indexOf(second)).toBeGreaterThan(1)
  }

  await press(visit, 'Select multiple items')
  await press(visit, 'Select all')
  await look(visit, `quiz-select-${name}`)
  await press(visit, 'Delete selected')
  await agree(visit, 'Delete selected')
  await says(visit, '6 questions removed from the quiz. They are still in the question bank.')
  await expect.poll(() => slots().count()).toBe(0)
  expect(await visit.problems()).toEqual([])
})

test('a tag that no question has any more can be taken off a random question', long, async () => {
  const quiz = await newQuiz('Old tags')
  const make = makers(program.db, await readColumns(program.db))
  const { id: top } = await program.db.selectFrom('question_categories').select('id').where('course_id', '=', course).where('parent_id', 'is', null).executeTakeFirstOrThrow()
  const { id: section_id } = await program.db.selectFrom('quiz_sections').select('id').where('activity_id', '=', quiz.id).executeTakeFirstOrThrow()
  await make.quizSlot({ activity_id: quiz.id, section_id, question_id: null, random_category_id: top, random_tags: ['gone'] })
  const visit = await program.open('teacher')
  const { page } = visit
  await visit.go(`/activities/${quiz.id}/questions`)
  await choose(visit, 'Actions for question 1', 'Edit random question')
  await page.getByRole('dialog').getByLabel('gone').uncheck({ timeout: 10_000 })
  await press(visit, 'Save changes')
  await says(visit, 'Random question changed. It counts for new attempts.')
  expect(await visit.problems()).toEqual([])
})

test.each(both)('a teacher marks attempts: %s', long, async (name, window) => {
  const visit = await program.open('teacher', window)
  const { page } = visit
  const make = makers(program.db, await readColumns(program.db))
  const quiz = await newQuiz(`Marking ${name}`)
  const [essay, choice] = [await make.questionIn(quiz, 'essay'), await make.questionIn(quiz, 'single_choice')]
  for (const who of ['student1', 'student2']) {
    const { id: user_id } = await program.db.selectFrom('users').select('id').where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow()
    const attempt = await make.quizAttempt({ activity_id: quiz.id, user_id, status: 'submitted', submitted_at: new Date() })
    await make.quizAnswer({ quiz_attempt_id: attempt.id, question_id: essay.id, response: { text: 'The Earth is tilted.\n\nSo the light falls at an angle.' } })
    await make.quizAnswer({ quiz_attempt_id: attempt.id, question_id: choice.id, response: { selected: ['a2'] }, points: 0 })
  }
  await visit.go(`/activities/${quiz.id}/attempts`)
  await look(visit, `attempts-${name}`)
  await page.getByLabel('Show', { exact: true }).selectOption('Marked')
  await says(visit, 'No attempts match')
  await page.getByLabel('Show', { exact: true }).selectOption('Needs marking')
  await page
    .getByRole('link', { name: /^Open attempt 1 by/ })
    .first()
    .click()
  await says(visit, 'Needs a mark')
  await look(visit, `mark-${name}`)
  const points = page.getByLabel(/^Points out of/).first()
  await points.fill('99')
  await press(visit, 'Save marks')
  await says(visit, /^The mark cannot be above/)
  await look(visit, `mark-wrong-${name}`, 'marking.save')
  await points.fill('1')
  const first = page.url()
  await press(visit, 'Save and mark the next one')
  await says(visit, 'Marks saved. This attempt is fully marked.')
  await page.waitForURL((url) => url.href !== first)

  // Somebody else is faster.
  const id = Number(page.url().match(/attempts\/(\d+)/)?.[1])
  await says(visit, 'Needs a mark')
  await program.db.updateTable('quiz_answers').set({ points: 0.5, feedback: 'Seen' }).where('quiz_attempt_id', '=', id).where('question_id', '=', essay.id).execute()
  await points.fill('0.75')
  await press(visit, 'Save marks')
  await says(visit, 'This mark is now 0.5.')
  await look(visit, `mark-clash-${name}`, 'marking.save')
  expect(await points.inputValue()).toBe('0.75')
  await expect.poll(() => page.getByLabel('Feedback').first().inputValue()).toBe('Seen')
  await press(visit, 'Save marks')
  const saved = () => program.db.selectFrom('quiz_answers').select(['points', 'feedback']).where('quiz_attempt_id', '=', id).where('question_id', '=', essay.id).execute()
  await expect.poll(saved).toEqual([{ points: 0.75, feedback: 'Seen' }])
  expect(await visit.problems()).toEqual([])
})
