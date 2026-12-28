import path from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { build, type Rolldown } from 'vite'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openChrome } from './kit.ts'

const web = path.join(import.meta.dirname, '../../web').replaceAll('\\', '/')
/** Three pages with a field each. What is typed on the second is not saved. */
const screens = `
  import { createElement as h, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { BrowserRouter, Link, Route, Routes } from 'react-router'
  import { useUnsaved } from '${web}/app/unsaved.ts'
  import { ConfirmDialog } from '${web}/ui/confirm.tsx'

  function Work() {
    const [text, setText] = useState('')
    useUnsaved(text !== '')
    return h('main', null, h('input', { 'aria-label': 'Work', value: text, onChange: (event) => setText(event.target.value) }), h(Link, { to: '/end' }, 'On'))
  }
  const pages = { '/': h(Link, { to: '/middle' }, 'Start'), '/middle': h(Link, { to: '/work' }, 'Middle'), '/work': h(Work), '/end': h('h1', null, 'End') }
  createRoot(document.querySelector('#root')).render(
    h(BrowserRouter, null, h(Routes, null, Object.entries(pages).map(([path, element]) => h(Route, { key: path, path, element }))), h(ConfirmDialog)),
  )
`

let chrome: Browser
let script: string
beforeAll(async () => {
  const virtual = {
    name: 'screens',
    resolveId: (id: string) => (id === 'screens' ? path.join(web, 'screens.js') : null),
    load: (id: string) => (id.endsWith('screens.js') ? screens : null),
  }
  const built = await build({ configFile: false, logLevel: 'error', plugins: [virtual], build: { write: false, rolldownOptions: { input: 'screens' } } })
  script = (built as Rolldown.RolldownOutput).output[0].code
  chrome = await openChrome()
})
afterAll(() => chrome?.close())

async function working(): Promise<Page> {
  const page = await chrome.newPage()
  await page.route('**/*', (route) =>
    route.request().url().endsWith('.js')
      ? route.fulfill({ contentType: 'text/javascript', body: script })
      : route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><script type="module" src="/screens.js"></script>' }),
  )
  await page.goto('http://unsaved.test/')
  await page.getByRole('link', { name: 'Start' }).click()
  await page.getByRole('link', { name: 'Middle' }).click()
  await page.getByLabel('Work').fill('Nearly done')
  return page
}
const at = (page: Page) => new URL(page.url()).pathname
const answer = async (page: Page, name: string) => {
  await page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
  await page.getByRole('alertdialog').waitFor({ state: 'detached' })
}

test('Back asks first, and goes where it was going', async () => {
  const page = await working()
  page.on('pageerror', (error) => console.log('DEBUG error', error.message))
  console.log('DEBUG before', await page.evaluate(() => JSON.stringify([location.pathname, history.state, history.length])))
  await page.evaluate(() => {
    ;(window as any).seen = []
    addEventListener('popstate', (event) => (window as any).seen.push([location.pathname, event.state, performance.now()]), true)
  })
  await page.evaluate(() => history.back())
  for (const wait of [50, 500, 2000, 4000]) {
    await page.waitForTimeout(wait)
    console.log('DEBUG after', wait, await page.evaluate(() => JSON.stringify([location.pathname, history.state, (window as any).seen, document.body.innerHTML.slice(0, 600)])))
  }
  await answer(page, 'Cancel')
  expect(at(page)).toBe('/work')
  expect(await page.getByLabel('Work').inputValue()).toBe('Nearly done')
  // Two pages at once, as from the list under the Back button.
  await page.evaluate(() => history.go(-2))
  await answer(page, 'Leave')
  await page.getByRole('link', { name: 'Start' }).waitFor()
  expect(at(page)).toBe('/')
})

test('a link asks first, and nothing asks when nothing is typed', async () => {
  const page = await working()
  await page.getByRole('link', { name: 'On' }).click()
  await answer(page, 'Cancel')
  expect(at(page)).toBe('/work')
  await page.getByLabel('Work').fill('')
  await page.evaluate(() => history.back())
  await page.getByRole('link', { name: 'Middle' }).waitFor()
  await page.goForward()
  await page.getByLabel('Work').fill('Again')
  await page.getByRole('link', { name: 'On' }).click()
  await answer(page, 'Leave')
  await page.getByRole('heading', { name: 'End' }).waitFor()
})
