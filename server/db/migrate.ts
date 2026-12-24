import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'kysely'
import { connect, type Db } from './client.ts'
import { installQueues } from './queues.ts'

const own = path.join(import.meta.dirname, 'migrations')
/** The last change to the tables in Noodle 1. */
const lastOfNoodle1 = '2026_02_01_190100_index_tables_that_grow'

/** Runs what is new in the folder, each file in one transaction. A plugin gives its own folder and its id. */
export async function migrate(db: Db, { folder = own, plugin = '' } = {}): Promise<string[]> {
  return db.connection().execute(async (db) => {
    // The web program and the worker can start at the same moment.
    await sql`select pg_advisory_lock(7466001)`.execute(db)
    try {
      const done = await run(db, folder, plugin)
      if (!plugin) await installQueues(db)
      return done
    } finally {
      await sql`select pg_advisory_unlock(7466001)`.execute(db)
    }
  })
}

async function run(db: Db, folder: string, plugin: string): Promise<string[]> {
  await sql`create table if not exists noodle_migrations (name text primary key, ran_at timestamp(0) not null default now())`.execute(db)
  const { rows } = await sql<{ name: string }>`select name from noodle_migrations`.execute(db)
  const before = new Set(rows.map((row) => row.name))
  const done: string[] = []

  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()) {
    const name = plugin ? `${plugin}/${file}` : file
    if (before.has(name)) continue
    const text = await readFile(path.join(folder, file), 'utf8')
    await db.transaction().execute(async (trx) => {
      if (name !== '0001_noodle_1.sql' || !(await isNoodle1(trx))) await sql.raw(text).execute(trx)
      await sql`insert into noodle_migrations (name) values (${name})`.execute(trx)
    })
    done.push(name)
  }
  return done
}

/** True for the database of an existing site, which has the tables of 0001 already. */
async function isNoodle1(db: Db): Promise<boolean> {
  const { rows } = await sql<{ found: boolean }>`select to_regclass('migrations') is not null and to_regclass('courses') is not null as found`.execute(db)
  if (!rows[0]?.found) return false
  const last = await sql`select 1 from migrations where migration = ${lastOfNoodle1}`.execute(db)
  if (last.rows.length === 0) throw new Error('This is the database of an older Noodle 1. Update that site to the last version of Noodle 1 first.')
  return true
}

if (import.meta.main) {
  const db = connect({ max: 1, seconds: 3600 })
  try {
    const done = await migrate(db)
    console.log(done.length > 0 ? done.join('\n') : 'Nothing to do.')
  } finally {
    await db.destroy()
  }
}
