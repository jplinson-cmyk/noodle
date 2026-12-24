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
