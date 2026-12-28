import '../kit/env.ts'
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { sql } from 'kysely'
import { type Browser, type BrowserContextOptions, chromium, type Page } from 'playwright-core'
import { root } from '../../server/config.ts'
import { connect, type Db } from '../../server/db/client.ts'
import { demo } from '../../server/demo.ts'
import { copyOf, onServer, template } from '../kit/database.ts'
import { prefix, runFolder } from '../kit/env.ts'
import { openBrowser } from '../kit/session.ts'

/** Accounts of the demo data. */
export type Who = 'admin' | 'teacher' | 'assistant' | 'student1' | 'student2' | 'student3' | 'student4' | 'student5'
export type Look = { width?: number; height?: number; dark?: boolean }

export type Program = {
  url: string
  /** The database of this program: look in it, or change it, while the program runs. */
  db: Db
  /** A new browser window in which this person is logged in. Null: nobody is. */
  open(who?: Who | null, look?: Look): Promise<Visit>
  stop(): Promise<void>
}

export type Visit = {
  /** Everything else that Playwright can: page.getByRole('button', { name: 'Save' }).click(). */
  page: Page
  /** Opens an address of the site, such as '/courses/1', and waits until nothing is loading. */
  go(address: string): Promise<void>
  /** The whole page as a png. */
  shot(file: string): Promise<void>
  /** What went wrong since the last time, and what is wrong with the page as it is now. Empty when all is well. */
  problems(): Promise<string[]>
}

/** Starts the built program on a port, a database and a folder of its own, with the demo data. */
export async function startProgram(): Promise<Program> {
  await build()
  const { database, storage, drop } = await demoSite('browser')
  const port = await freePort()
  const url = `http://localhost:${port}`
  const server = await start(process.execPath, ['--import', pathToFileURL(path.join(import.meta.dirname, 'unfinished.ts')).href, 'server/main.ts'], url, {
    cwd: root,
    env: { ...process.env, APP_ENV: 'local', APP_URL: url, HOST: '127.0.0.1', PORT: String(port), DB_DATABASE: database, STORAGE_FOLDER: storage },
  }).catch(async (error) => {
    await drop()
    throw error
  })
  const db = connect({ database, max: 2 })
  const chrome = await openChrome()

  return {
    url,
    db,
    async open(who = null, look = {}) {
      const person = who && (await db.selectFrom('users').select('id').where('email', '=', `${who}@noodle.test`).executeTakeFirstOrThrow())
      const { cookies, ready } = openBrowser(db, person)
      await ready
      return visit(chrome, url, cookies, look)
    },
    async stop() {
      // Now and then one of them hangs. The others are cleaned up all the same, and this says which one it was.
      const steps = { 'The browser': () => chrome.close(), 'The database connection': () => db.destroy(), 'The program': server.stop, 'The database': drop }
      for (const [name, step] of Object.entries(steps)) {
        const late = new Promise((resolve) => setTimeout(resolve, 30_000, 'late').unref())
        if ((await Promise.race([step(), late])) === 'late') console.warn(`${name} did not stop within 30 seconds.`)
      }
    },
  }
}

/** A database and a folder with the demo data, the same rows with the same ids every time on one day. */
export async function demoSite(name: string): Promise<{ database: string; storage: string; drop: () => Promise<void> }> {
  const { filename } = import.meta
  const sources = [filename, path.join(root, 'server/demo.ts'), path.join(root, 'tests/kit/make.ts')]
  // Its dates go by the day it is made.
  const full = await template(`demo${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`, keepDemo, sources)
  const database = `${prefix}${name}_${process.pid}`
  await copyOf(full, database)

  // Other programs of this run have theirs beside it.
  const storage = path.join(runFolder, `${name}-${process.pid}`)
  const db = connect({ database, max: 1 })
  try {
    mkdirSync(path.join(storage, 'files'), { recursive: true })
    const { rows } = await sql<{ path: string; content: Buffer }>`select path, content from kit.files`.execute(db)
    for (const file of rows) writeFileSync(path.join(storage, file.path), file.content)
  } finally {
    await db.destroy()
  }
  return {
    database,
    storage,
    async drop() {
      await onServer((query) => query(`drop database if exists "${database}" with (force)`))
      rmSync(storage, { recursive: true, force: true, maxRetries: 3 })
    },
  }
}

/** Its files lie in the database too, so that a copy of the database has everything. */
async function keepDemo(db: Db): Promise<void> {
  const folder = path.join(runFolder, `demo-${process.pid}`)
  // Ids from 1, so that the first course is /courses/1.
  await sql`select setval(oid::regclass, 1, false) from pg_class where relkind = 'S' and relnamespace = 'public'::regnamespace`.execute(db)
  await demo(db, folder)
  await sql`create table kit.files (path text not null, content bytea not null)`.execute(db)
  for (const name of readdirSync(path.join(folder, 'files'))) {
    await sql`insert into kit.files values (${`files/${name}`}, ${readFileSync(path.join(folder, 'files', name))})`.execute(db)
  }
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
}

const newest = (folder: string): number =>
  Math.max(...readdirSync(folder, { recursive: true, withFileTypes: true }).map((file) => statSync(path.join(file.parentPath, file.name)).mtimeMs))

/** Builds the screens when something in them is newer than the last build. Two runs do not build at the same moment. */
async function build(): Promise<void> {
  await onServer(async () => {
    const index = path.join(root, 'dist/index.html')
    if (existsSync(index) && statSync(index).mtimeMs > Math.max(newest(path.join(root, 'web')), newest(path.join(root, 'shared')))) return
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, 'build.ts')], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production' },
    })
    if (status !== 0) throw new Error(`The screens could not be built.\n${stdout}\n${stderr}`)
  }, 'screens')
}

/** One of 8200 to 8299 that nothing uses. */
export function freePort(): Promise<number> {
  const port = 8200 + Math.floor(Math.random() * 100)
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(freePort()))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)))
  })
}

/** Starts a server and waits until it answers. */
export async function start(command: string, args: string[], url: string, options: { cwd: string; env: NodeJS.ProcessEnv }): Promise<{ stop: () => Promise<void> }> {
  const child: ChildProcess = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (text) => (output = (output + text).slice(-5000)))
  const ended = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const kill = () => void child.kill()
  process.once('exit', kill)

  const stop = async () => {
    process.off('exit', kill)
    kill()
    await ended
  }
  // Generous, because several runs share a PC.
  for (const until = Date.now() + 90_000; ; ) {
    if (child.exitCode !== null) throw new Error(`The server stopped at once.\n${output}`)
    if (
      await fetch(url).then(
        () => true,
        () => false,
      )
    )
      return { stop }
    if (Date.now() > until) {
      await stop()
      throw new Error(`The server does not answer.\n${output}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

/** The Chrome of this PC, without a window. */
export const openChrome = (): Promise<Browser> => chromium.launch({ channel: 'chrome' })

/** A window of its own, with its own cookies. */
export async function visit(chrome: Browser, url: string, cookies: Record<string, string>, { width = 1280, height = 900, dark = false }: Look = {}): Promise<Visit> {
  const options: BrowserContextOptions = { baseURL: url, viewport: { width, height }, reducedMotion: 'reduce', locale: 'en-GB', timezoneId: 'UTC' }
  const context = await chrome.newContext(options)
  await context.addCookies(Object.entries(cookies).map(([name, value]) => ({ name, value, url })))
  // The second one is the name in Noodle 1.
  if (dark)
    await context.addInitScript(() => {
      for (const name of ['noodle.appearance', 'flux.appearance']) localStorage.setItem(name, 'dark')
    })
  const page = await context.newPage()

  let found: string[] = []
  page.on('pageerror', (error) => found.push(`Error: ${error.message}`))
  // Chrome also writes a line for every answer from 400 on; those are below, with their address.
  page.on('console', (line) => line.type() === 'error' && !line.text().startsWith('Failed to load resource') && found.push(`Console: ${line.text()}`))
  const reading: Promise<unknown>[] = []
  page.on('response', (answer) => {
    const [status, { pathname }] = [answer.status(), new URL(answer.url())]
    // Which questions go out together is a matter of luck, so each that fails has a line of its own.
    const asked = pathname.split(',').map((one) => (one.startsWith('/') ? one : `/api/${one}`))
    if (status >= 400) for (const one of asked) found.push(`${status}: ${one}`)
    // Only some of them failed.
    if (status === 207)
      reading.push(
        answer.json().then(
          (parts: { error?: { data: { httpStatus: number } } }[]) => {
            for (const [i, { error }] of parts.entries()) if (error) found.push(`${error.data.httpStatus}: ${asked[i]}`)
          },
          () => found.push(`207: ${pathname}`),
        ),
      )
  })
  // Leaving a page breaks off what it was still loading.
  page.on('requestfailed', (request) => request.failure()?.errorText !== 'net::ERR_ABORTED' && found.push(`${request.failure()?.errorText}: ${request.url()}`))

  return {
    page,
    async go(address) {
      await page.goto(address, { waitUntil: 'networkidle', timeout: 90_000 })
    },
    async shot(file) {
      mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
      await page.screenshot({ path: file, fullPage: true, animations: 'disabled' })
    },
    async problems() {
      await Promise.all(reading.splice(0))
      const all = [...found, ...(await page.evaluate(look))]
      found = []
      return all
    },
  }
}

/** Runs in the page. */
function look(): string[] {
  const show = (element: Element) => (element.cloneNode() as Element).outerHTML.slice(0, 200)
  const every = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].filter(
      (element) => element.checkVisibility({ visibilityProperty: true }) && !element.closest('[aria-hidden=true], [inert]'),
    )
  const labelled = (element: HTMLElement) => ['aria-label', 'aria-labelledby', 'title'].some((name) => element.getAttribute(name)?.trim())
  const labels = (element: HTMLElement) => [...((element as HTMLInputElement).labels ?? [])].some((label) => label.textContent.trim())
  const words = (element: HTMLElement) => element.textContent.trim() || element.querySelector('img[alt]:not([alt=""]), [aria-label]')

  const nameless = [
    ...every('input:not([type=hidden], [type=submit], [type=button]), select, textarea, [contenteditable=true], [role=textbox], [role=combobox]').filter(
      (field) => !labelled(field) && !labels(field) && !(field.matches('button') && words(field)),
    ),
    ...every('button, a[href], summary, [role=button], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [role=radio]').filter(
      (one) => !labelled(one) && !labels(one) && !words(one),
    ),
    ...every('iframe').filter((frame) => !labelled(frame)),
    ...every('img:not([alt])'),
  ]

  const { scrollWidth, clientWidth } = document.documentElement
  const wide = scrollWidth <= clientWidth ? [] : every('body *').filter((element) => element.getBoundingClientRect().right > clientWidth + 1)
  // The outermost ones say enough.
  const outermost = wide.filter((element) => !wide.includes(element.parentElement as HTMLElement)).slice(0, 3)
  return [
    ...[...new Set(nameless)].map((element) => `No label: ${show(element)}`),
    ...(scrollWidth > clientWidth ? [`Wider than the window by ${scrollWidth - clientWidth} px: ${outermost.map(show).join(' ')}`] : []),
  ]
}
