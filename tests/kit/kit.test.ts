import { sql } from 'kysely'
import { expect, test } from 'vitest'
import { makeKit } from './index.ts'
import { withoutFactory } from './make.ts'

test('every table has a factory, and each one makes a row without any help', async () => {
  const t = await makeKit()
  const special = ['groupOf', 'questionIn', 'teacher', 'assistant', 'student']
  for (const [name, make] of Object.entries(t.make)) {
    if (!special.includes(name)) await (make as () => Promise<object>)()
  }
  const { rows } = await sql<{ name: string }>`
    select relname as name from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname not like '%migrations' order by 1`.execute(t.db)
  const empty: string[] = []
  for (const { name } of rows) {
    const { rows: found } = await sql`select 1 from ${sql.table(name)} limit 1`.execute(t.db)
    if (found.length === 0) empty.push(name)
  }
  expect(empty.filter((name) => !(withoutFactory as readonly string[]).includes(name))).toEqual([])
})

test('a new kit starts with no rows and with the real time', async () => {
  const first = await makeKit()
  await first.at('2026-01-05 09:00')
  const course = await first.make.course()
  expect(course.created_at).toEqual(new Date('2026-01-05T09:00:00Z'))
  const row = await first.db.insertInto('categories').values({ name: 'Arts' }).returning('created_at').executeTakeFirstOrThrow()
  expect(row.created_at).toEqual(new Date('2026-01-05T09:00:00Z'))

  const second = await makeKit()
  expect(await second.db.selectFrom('courses').selectAll().execute()).toEqual([])
  expect(Date.now()).toBeGreaterThan(Date.parse('2026-06-01'))
  expect(Math.abs(((await second.make.course()).created_at as Date).getTime() - Date.now())).toBeLessThan(5000)
})

test('two callers work at the same moment, and the second waits for the row of the first', async () => {
  const t = await makeKit()
  const course = await t.make.course()
  const order: string[] = []
  let firstHasIt = () => {}
  const started = new Promise<void>((resolve) => {
    firstHasIt = resolve
  })
  const work = (name: string, before: () => Promise<void> | void) =>
    t.db.transaction().execute(async (trx) => {
      await trx.selectFrom('courses').select('id').where('id', '=', course.id).forUpdate().execute()
      order.push(`${name} has it`)
      await before()
      order.push(`${name} is done`)
    })
  const first = work('first', async () => {
    firstHasIt()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  await started
  await Promise.all([first, work('second', () => {})])
  expect(order).toEqual(['first has it', 'first is done', 'second has it', 'second is done'])
})

test('a test starts in less than 150 ms', async () => {
  await makeKit()
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    const t = await makeKit()
    await t.make.student(await t.make.course())
    const from = performance.now()
    await makeKit()
    times.push(performance.now() - from)
  }
  expect(times.sort((a, b) => a - b)[5]).toBeLessThan(150)
})
