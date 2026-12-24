import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'kysely'
import { afterEach, describe, expect, it } from 'vitest'
import { connect } from '../../server/db/client.ts'
import { migrate } from '../../server/db/migrate.ts'
import { onServer } from '../kit/database.ts'
import { prefix } from '../kit/env.ts'
import { makeKit } from '../kit/index.ts'

describe('times', () => {
  const before = process.env.TZ
  afterEach(() => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })

  it.each(['UTC', 'Asia/Manila', 'America/New_York'])('go in and come back in UTC on a PC in %s', async (zone) => {
    process.env.TZ = zone
    expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe({ UTC: 0, 'Asia/Manila': -480, 'America/New_York': 240 }[zone])
    const t = await makeKit()
    // In the night when the clocks of New York change.
    const at = new Date('2026-03-08T07:30:15.900Z')
    const { id } = await t.make.course({ starts_at: at })
    const row = await t.db
      .selectFrom('courses')
      .select(['starts_at', sql<string>`starts_at::text`.as('text')])
      .where('id', '=', id)
      .executeTakeFirstOrThrow()
    expect(row.text).toBe('2026-03-08 07:30:15')
    expect(row.starts_at?.toISOString()).toBe('2026-03-08T07:30:15.000Z')

    const found = async (from: Date, to: Date) =>
      (await t.db.selectFrom('courses').select('id').where('starts_at', '>=', from).where('starts_at', 'in', [to, from]).execute()).length
    expect(await found(at, at)).toBe(1)
    expect(await found(new Date('2026-03-08T07:30:16Z'), at)).toBe(0)
    const raw = await sql<{ same: boolean }>`select starts_at = ${at} as same from courses`.execute(t.db)
    expect(raw.rows[0]?.same).toBe(true)
    // What the database fills in itself is UTC, too.
    const made = await t.db.insertInto('settings').values({ key: 'x', value: '1' }).returning('created_at').executeTakeFirstOrThrow()
    expect(Math.abs((made.created_at as Date).getTime() - Date.now())).toBeLessThan(5000)
  })
})

it('gives numbers for big and exact numbers, dates as text and JSON as values', async () => {
  const t = await makeKit()
  const { rows } = await sql`select 9007199254740991::bigint as big, 12.50::numeric as exact, date '2026-02-04' as day, '{"a":[1]}'::json as json`.execute(t.db)
  expect(rows[0]).toEqual({ big: 9007199254740991, exact: 12.5, day: '2026-02-04', json: { a: [1] } })
})

// Making all the tables takes a while on a busy PC.
describe('migrate', { timeout: 120_000 }, () => {
  const inNewDatabase = async (work: (db: ReturnType<typeof connect>) => Promise<void>) => {
    const name = `${prefix}migrate_${process.pid}`
    await onServer((query) => query(`create database "${name}" template template0 encoding 'UTF8'`))
    const db = connect({ database: name, max: 3 })
    try {
      await work(db)
    } finally {
      await db.destroy()
      await onServer((query) => query(`drop database "${name}" with (force)`))
    }
  }

  it('makes a new database once, also when two programs start together', () =>
    inNewDatabase(async (db) => {
      const both = await Promise.all([migrate(db), migrate(db)])
      expect(both.flat()).toEqual(expect.arrayContaining(['0001_noodle_1.sql', '0002_noodle_2.sql']))
      expect(new Set(both.flat()).size).toBe(both.flat().length)
      expect(await migrate(db)).toEqual([])
      expect((await sql`select 1 from pgboss.queue`.execute(db)).rows).toHaveLength(4)
    }))

  it('takes over the database of Noodle 1 as it is, and logs everybody out', () =>
    inNewDatabase(async (db) => {
      const noodle1 = async (last: string) => {
        await sql`create table if not exists migrations (id serial primary key, migration varchar(255) not null, batch integer not null)`.execute(db)
        await sql`insert into migrations (migration, batch) values (${last}, 1)`.execute(db)
      }
      const only = await mkdtemp(path.join(tmpdir(), 'noodle-migrate-'))
      try {
        await copyFile(path.join(import.meta.dirname, '../../server/db/migrations/0001_noodle_1.sql'), path.join(only, '1.sql'))
        await migrate(db, { folder: only, plugin: 'old' })
      } finally {
        await rm(only, { recursive: true })
      }
      await sql`drop table noodle_migrations`.execute(db)
      await sql`create table sessions (id varchar(255) primary key, user_id bigint, ip_address varchar(45), user_agent text, payload text not null, last_activity integer not null)`.execute(
        db,
      )
      await sql`insert into sessions (id, payload, last_activity) values ('old', 'x', 0)`.execute(db)
      await db.insertInto('settings').values({ key: 'site_name', value: '"Our school"' }).execute()

      await noodle1('2026_01_01_000000_something_older')
      await expect(migrate(db)).rejects.toThrow('older Noodle 1')
      await noodle1('2026_02_01_190100_index_tables_that_grow')
      expect(await migrate(db)).toContain('0001_noodle_1.sql')
      expect(await db.selectFrom('settings').select('value').execute()).toEqual([{ value: '"Our school"' }])
      expect(await db.selectFrom('sessions').select('id').execute()).toEqual([])
    }))
})
