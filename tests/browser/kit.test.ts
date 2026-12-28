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

test('the bar marks the page that is open', async () => {
  const { page, go } = await program.open('teacher')
  const marked = page.getByRole('navigation', { name: 'Site' }).locator('[aria-current=page]')
  for (const [address, name] of [
    ['/', 'Home'],
    ['/dashboard', 'Dashboard'],
    ['/courses', 'My courses'],
  ] as const) {
    await go(address)
    expect(await marked.allInnerTexts(), address).toEqual([name])
  }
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
    // Nobody is logged in: the first is for everybody, the second is not.
    const both = await fetch(`/api/core.start,core.course?batch=1&input=${encodeURIComponent('{"1":{"courseId":1}}')}`)
    await both.text()
  })
  expect(await visit.problems()).toEqual([
    expect.stringMatching(/^Console: Broken/),
    '401: /files/1',
    '401: /api/core.course',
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
  const menu = page.getByRole('button', { name: 'Actions for Coursework', exact: true })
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
