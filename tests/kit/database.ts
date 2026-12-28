import './env.ts'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'kysely'
import pg from 'pg'
import { config } from '../../server/config.ts'
import { connect, type Db } from '../../server/db/client.ts'
import { migrate } from '../../server/db/migrate.ts'
import { prefix } from './env.ts'

/** What a test database has besides the tables of the program. The schema "kit" is not one of its schemas. */
const extras = [
  // now() of a query follows t.at(), also as the default of a column: "public" comes before the functions of PostgreSQL.
  'create schema kit',
  'create table kit.clock (at timestamptz not null)',
  "create function public.now() returns timestamptz language sql stable as 'select coalesce((select at from kit.clock), pg_catalog.now())'",
]
const extrasAfter = [
  // The queue has a clock of its own, which has to follow at() too.
  `create or replace function pgboss.job_now() returns timestamptz language sql stable as 'select public.now()'`,
  // Deleting from a table with nothing in it costs next to nothing, and TRUNCATE costs a file for each table.
  `create function kit.clean() returns void language plpgsql as $$
    declare t record;
    begin
      perform set_config('session_replication_role', 'replica', true), set_config('lock_timeout', '5s', true);
      for t in select c.oid::regclass as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and not c.relispartition and n.nspname not in ('pg_catalog', 'information_schema')
          and not (n.nspname = 'public' and c.relname in ('migrations', 'noodle_migrations'))
          and not (n.nspname = 'pgboss' and c.relname in ('version', 'queue', 'schedule', 'subscription'))
      loop execute 'delete from ' || t.name; end loop;
    end $$`,
  // Ids of two tables never look alike, so a test finds an id that went to the wrong place.
  `do $$ declare s record; n bigint := 0; begin
    for s in select c.oid::regclass as name from pg_class c where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace order by c.relname
    loop n := n + 100000; perform setval(s.name, n + 1, false); end loop;
  end $$`,
]

type Query = (text: string) => Promise<Record<string, unknown>[]>

/** With several runs at once the server has no place left now and then. That passes, so it waits for one. */
async function toServer(): Promise<pg.Client> {
  for (let tries = 1; ; tries++) {
    const client = new pg.Client({ ...config.database, database: 'postgres' })
    try {
      await client.connect()
      return client
    } catch (error) {
      if ((error as { code?: string }).code !== '53300' || tries === 60) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

/** Work on the server itself. Only databases with the prefix of the tests are made or dropped here. With a lock: one at a time, over all runs. */
export async function onServer<Result>(work: (query: Query) => Promise<Result>, lock?: 'template' | 'screens'): Promise<Result> {
  const client = await toServer()
  try {
    if (lock) await client.query(`select pg_advisory_lock(hashtextextended('${prefix}${lock}', 0))`)
    return await work(async (text) => (await client.query(text)).rows)
  } finally {
    await client.end()
  }
}

const quote = (name: string) => {
  if (!name.startsWith(prefix) || !/^\w+$/.test(name)) throw new Error(`${name} is not a database of the tests.`)
  return `"${name}"`
}

/** A database that other ones are copied from. It is made again when the migrations or this file change. */
export async function template(kind = 'empty', fill?: (db: Db) => Promise<void>, sources: string[] = []): Promise<string> {
  const migrations = path.join(import.meta.dirname, '../../server/db/migrations')
  const files = [
    import.meta.filename,
    path.join(migrations, '../migrate.ts'),
    path.join(migrations, '../queues.ts'),
    ...sources,
    ...readdirSync(migrations).map((file) => path.join(migrations, file)),
  ]
  const hash = createHash('sha1')
  for (const file of files) hash.update(readFileSync(file))
  const name = `${prefix}${kind}_${hash.digest('hex').slice(0, 10)}`

  const isThere = async (query: Query) => (await query(`select 1 from pg_database where datname = '${name}'`)).length > 0
  if (await onServer(isThere)) return name
  await onServer(async (query) => {
    if (await isThere(query)) return
    const building = quote(`${name}_new`)
    await query(`drop database if exists ${building} with (force)`)
    await query(`create database ${building} template template0 encoding 'UTF8'`)
    await query(`alter database ${building} set search_path = public, pg_catalog`)
    const db = connect({ database: `${name}_new`, max: 2, seconds: 120 })
    try {
      for (const text of extras) await sql.raw(text).execute(db)
      await migrate(db)
      for (const text of extrasAfter) await sql.raw(text).execute(db)
      await fill?.(db)
    } finally {
      await db.destroy()
    }
    await query(`alter database ${building} rename to ${quote(name)}`)
  }, 'template')
  return name
}

/** A new database with the content of the template. One that is there already is thrown away. */
export async function copyOf(templateName: string, name: string): Promise<void> {
  await onServer(async (query) => {
    await query(`drop database if exists ${quote(name)} with (force)`)
    await copy(query, templateName, name)
  })
}

async function copy(query: Query, templateName: string, name: string): Promise<void> {
  await query(`create database ${quote(name)} template ${quote(templateName)}`)
  await query(`alter database ${quote(name)} set search_path = public, pg_catalog`)
}

/**
 * A database for this worker alone, until give() is called. Copying one takes seconds, so they stay for the next run:
 * the first that no other worker has is taken, and kit.clean() empties it.
 */
export async function takeDatabase(): Promise<{ name: string; give: () => Promise<void> }> {
  const empty = await template()
  const client = await toServer()
  const query = async (text: string) => (await client.query(text)).rows
  for (let number = 1; ; number++) {
    const name = `${empty}_${number}`
    // The lock goes when the connection ends, also when the worker breaks off.
    const [lock] = await query(`select pg_try_advisory_lock(hashtextextended('${name}', 0)) as mine`)
    if (!lock?.mine) continue
    if ((await query(`select 1 from pg_database where datname = '${name}'`)).length === 0) await copy(query, empty, name)
    return { name, give: () => client.end() }
  }
}

/** Drops databases of the tests: those of other migrations that are a day old, or all of them. */
export async function dropDatabases({ all = false } = {}): Promise<void> {
  const now = all ? '' : await template()
  await onServer(async (query) => {
    const old = await query(`
      select datname from pg_database where starts_with(datname, '${prefix}')
        ${all ? '' : `and not starts_with(datname, '${now}') and (pg_stat_file('base/' || oid || '/PG_VERSION', true)).modification < now() - interval '1 day'`}`)
    for (const { datname } of old) await query(`drop database if exists ${quote(String(datname))} with (force)`)
  }, 'template')
}

// node tests/kit/database.ts: removes every database that the tests have left on the server.
if (import.meta.main) await dropDatabases({ all: true })
