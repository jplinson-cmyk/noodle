import './env.ts'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import { afterAll, vi } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { config } from '../../server/config.ts'
import { type Context, type PersonContext, systemContext } from '../../server/core/context.ts'
import { runJob, runWaiting } from '../../server/core/jobs.ts'
import { forgetAll } from '../../server/core/limits.ts'
import { all } from '../../server/core/module.ts'
import { demandPerson } from '../../server/core/visit.ts'
import { connect, type Db } from '../../server/db/client.ts'
import { type Api, apiFor, type Http, httpFor } from './api.ts'
import { takeDatabase } from './database.ts'
import { type Make, makers, readColumns } from './make.ts'
import { type Everybody, everybody } from './people.ts'
import { type Browser, contextFor, openBrowser, type Person } from './session.ts'

export type { Api, Http } from './api.ts'
export type { Given, Make, Row } from './make.ts'
export { questionKinds, quizReview, testPassword } from './make.ts'
export type { Everybody, Outcome, Role } from './people.ts'

export type Kit = {
  /** The database of this test, with all tables and no rows. */
  db: Db
  /** A row of any table: t.make.course({ title: 'Astronomy' }). What is not given gets a sensible value. */
  make: Make
  /** The API as this person: t.as(student).assignments.submit({ ... }). Null: nobody is logged in. */
  as(user: Person | null): Api
  /** Whole requests as this person, for downloads, uploads and what is about headers and cookies. */
  http(user: Person | null): Http
  /** Guest, stranger, student, ... of a course, and expectRights() to ask what each of them may do. */
  everybody(course: { id: number }): Promise<Everybody>
  /** For calling functions of the core and of a module directly, without a person. */
  ctx: Context
  /** The same as this person. A context is one request and remembers what it has read, so take a new one after a change. */
  ctxOf(user: Person): Promise<PersonContext>
  jobs: {
    /** Does this job now. Throws when it fails, a planned one too. */
    run(name: string, data?: unknown): Promise<void>
    /** Does everything that waits, and what that asks for, and gives the names in order. */
    all(): Promise<string[]>
  }
  /** What was sent, the oldest first. Mails go out in jobs, so call t.jobs.all() before. */
  mails(): Promise<{ to: string; subject: string; text: string; html: string; replyTo?: { address: string } }[]>
  /** The bell of one person, the newest first. */
  notices(user: Person): Promise<{ type: string; title: string; body?: string | null; url: string }[]>
  /** Sets the clock of the program and of the database. It stands still from then on. In UTC. */
  at(moment: string | Date): Promise<void>
}

async function start() {
  const { name, give } = await takeDatabase()
  config.database.database = name
  const db = connect({ max: 4 })
  // Made when a test first asks for it, so that a file of tests can add a module before.
  let app: Promise<FastifyInstance> | undefined
  const theApp = () => {
    app ??= buildApp(db)
    return app
  }
  afterAll(async () => {
    await (await app)?.close()
    await db.destroy()
    await give()
  })
  return { db, columns: await readColumns(db), app: theApp }
}

// Once for each file of tests, while it is loaded: the first copy of the database takes seconds, and no test has to wait for it.
const { db, columns, app } = await start()

/** A clean start for one test: no rows, no files, no mails, the real time. Call it in each test, or in beforeEach. */
export async function makeKit(): Promise<Kit> {
  vi.useRealTimers()
  await sql`select kit.clean()`.execute(db)
  rmSync(config.storage, { recursive: true, force: true, maxRetries: 3 })
  forgetAll()

  const make = makers(db, columns)
  const browsers = new Map<number | undefined, Browser>()
  const browserOf = (user: Person | null) => {
    const browser = browsers.get(user?.id) ?? openBrowser(db, user)
    browsers.set(user?.id, browser)
    return browser
  }
  const as = (user: Person | null) => apiFor(db, browserOf(user))

  return {
    db,
    make,
    as,
    http: (user) => httpFor(app, browserOf(user)),
    everybody: (course) => everybody(db, make, as, course),
    ctx: systemContext(db),
    async ctxOf(user) {
      const ctx = await contextFor(db, browserOf(user))
      demandPerson(ctx)
      return ctx
    },
    jobs: {
      async run(name, data) {
        const job = all('jobs').find((one) => one.name === name)
        if (!job) throw new Error(`There is no job ${name}.`)
        await runJob(db, { job: name, data })
        if (!job.every) return
        const last = await db.selectFrom('scheduled_runs').select(['ok', 'output']).where('task', '=', name).orderBy('id', 'desc').limit(1).executeTakeFirst()
        if (last && !last.ok) throw new Error(last.output ?? `The job ${name} failed.`)
      },
      all: () => runWaiting(db),
    },
    async mails() {
      const folder = path.join(config.storage, 'mail')
      const names = existsSync(folder) ? readdirSync(folder) : []
      return names
        .map((name) => path.join(folder, name))
        .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
        .map((file) => JSON.parse(readFileSync(file, 'utf8')))
    },
    async notices({ id }) {
      const rows = await db
        .selectFrom('notifications')
        .select(['type', 'data'])
        .where('notifiable_type', '=', 'user')
        .where('notifiable_id', '=', id)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .execute()
      return rows.map(({ type, data }) => ({ ...JSON.parse(data), type }))
    },
    async at(moment) {
      const time = typeof moment === 'string' ? new Date(`${moment.replace(' ', 'T')}Z`) : moment
      vi.setSystemTime(time)
      await sql`delete from kit.clock`.execute(db)
      await sql`insert into kit.clock (at) values (${time.toISOString()})`.execute(db)
    },
  }
}
