import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Program, startProgram } from './kit.ts'

let program: Program
beforeAll(async () => {
  program = await startProgram()
}, 180_000)
afterAll(() => program?.stop())

test('a person is logged in without a password, and the window looks as asked', async () => {
  const visit = await program.open('teacher', { width: 390, dark: true })
  await visit.go('/')
  expect(await visit.page.evaluate(() => [innerWidth, document.documentElement.classList.contains('dark')])).toEqual([390, true])
  const start = await visit.page.evaluate(async () => (await fetch('/api/core.start')).json())
  expect(JSON.stringify(start)).toContain('Tomas Reyes')
})

test('problems() finds what is wrong with a page', async () => {
  const visit = await program.open()
  await visit.go('/login')
  await visit.problems()
  await visit.page.evaluate(async () => {
    document.body.innerHTML = `
      <label>Name <input id="good"></label><button aria-label="Close"></button><img alt="" src="/favicon.svg">
      <input id="bad" placeholder="Name"><button id="empty"></button><div id="wide">x</div>`
    ;(document.querySelector('#wide') as HTMLElement).style.width = '3000px'
    console.error('Broken')
    await fetch('/files/1')
  })
  expect(await visit.problems()).toEqual([
    expect.stringMatching(/^Console: Broken/),
    '401: /files/1',
    expect.stringMatching(/^No label: <input id="bad"/),
    expect.stringMatching(/^No label: <button id="empty"/),
    expect.stringMatching(/^Wider than the window by .*id="wide"/),
  ])
  expect(await visit.problems()).toHaveLength(3)
})

test('the focus goes back to where it was when a dialog closes, and to the button of a menu', async () => {
  const { course_id } = await program.db.selectFrom('grade_categories').select('course_id').where('name', '=', 'Coursework').executeTakeFirstOrThrow()
  const visit = await program.open('teacher')
  const { page } = visit
  await visit.go(`/courses/${course_id}/grades/setup`)
  const menu = page.getByRole('button', { name: 'Actions for Coursework' })
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)
  for (const [line, role] of [
    ['Edit category', 'dialog'],
    ['Delete category', 'alertdialog'],
  ] as const) {
    await menu.press('Enter')
    await page.getByRole('menuitem', { name: line }).press('Enter')
    await page.getByRole(role).waitFor()
    await expect.poll(() => page.evaluate((role) => document.activeElement?.closest(`[role=${role}]`) !== null, role)).toBe(true)
    await page.keyboard.press('Escape')
    await page.getByRole(role).waitFor({ state: 'detached' })
    await expect.poll(focused, { message: line }).toBe('Actions for Coursework')
  }
  expect(await visit.problems()).toEqual([])
})

test('Back asks before it leaves something that is not saved', async () => {
  const { id, activity_id } = await program.db.selectFrom('submissions').select(['id', 'activity_id']).where('status', '=', 'submitted').orderBy('id').executeTakeFirstOrThrow()
  const visit = await program.open('teacher')
  const { page } = visit
  const list = `/activities/${activity_id}/submissions`
  await visit.go(list)
  await page.locator(`a[href^="/submissions/${id}"]`).first().click()
  const comments = page.getByLabel('Feedback comments')
  await comments.fill('Nearly done')
  const answer = async (name: string) => {
    await page.goBack()
    await page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
    await page.getByRole('alertdialog').waitFor({ state: 'detached' })
  }
  await answer('Cancel')
  expect(new URL(page.url()).pathname).toBe(`/submissions/${id}`)
  expect(await comments.inputValue()).toBe('Nearly done')
  await answer('Leave')
  await page.waitForURL((url) => url.pathname === list)
  await page.getByRole('heading', { name: 'Submissions' }).waitFor()
  expect(await visit.problems()).toEqual([])
})
