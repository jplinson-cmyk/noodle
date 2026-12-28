import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'kysely'
import { beforeAll, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { openArchive } from '../../server/modules/backups/archive.ts'
import { restoreCourse } from '../../server/modules/backups/restore-course.ts'
import { gradeTables, kindOf, tablesOf } from '../../server/modules/backups/tables.ts'
import { writeCourse } from '../../server/modules/backups/write-course.ts'
import { demo } from '../../server/demo.ts'
import { type Kit, makeKit } from '../kit/index.ts'

/** The demo data has a course with every kind of activity, and work of students in it. */
let t: Kit
beforeAll(async () => {
  t = await makeKit()
  await demo(t.db, config.storage)
})

/** How many rows of each table hang on a course. */
async function counts(courseId: number): Promise<Record<string, number>> {
  const ids = new Map([['courses', [courseId]]])
  const result: Record<string, number> = {}
  for (const { name, parent, columns } of await tablesOf(t.ctx, true)) {
    if (!parent) continue
    const above = ids.get(parent[0]) ?? []
    const key = columns.has('id') ? 'id' : 'activity_id'
    const { rows } = await sql<{ id: number }>`select ${sql.ref(columns.has(key) ? key : parent[1])} as id from ${sql.table(name)} where ${sql.ref(parent[1])} = any(${above})
      ${['sections', 'activities', 'grade_items'].includes(name) ? sql`and deleted_at is null` : sql``} ${name === 'calendar_events' ? sql`and type = 'course'` : sql``}`.execute(t.db)
    const found = rows.map((row) => row.id)
    ids.set(name, found)
    result[name] = found.length
    if (found.length > 0 && columns.has('id')) {
      const files = await t.db.selectFrom('files').select('id').where('attachable_type', '=', kindOf(name)).where('attachable_id', 'in', found).execute()
      if (files.length > 0) result[`files of ${name}`] = files.length
    }
  }
  return result
}

test('every course of the demo data comes back whole, and nothing in it has to be checked by hand', { timeout: 120_000 }, async () => {
  const admin = await t.db.selectFrom('users').selectAll().where('email', '=', 'admin@noodle.test').executeTakeFirstOrThrow()
  const courses = await t.db.selectFrom('courses').select(['id', 'title', 'code', 'category_id']).where('deleted_at', 'is', null).orderBy('id').execute()
  mkdirSync(config.storage, { recursive: true })
  const seen = new Set<string>()
  for (const course of courses) {
    const file = path.join(config.storage, `${course.id}.zip`)
    await writeCourse(t.ctx, course.id, file, { people: true, files: true, grades: true })
    const archive = await openArchive(file)
    const as = { title: course.title, code: `${course.code}-2`, category_id: course.category_id }
    const { course: copy, notes } = await restoreCourse(await t.ctxOf(admin), archive, as, true)
    await archive.close()
    const [before, after] = [await counts(course.id), await counts(copy.id)]
    expect({ title: course.title, notes, rows: after }).toEqual({ title: course.title, notes: { missing_people: 0, missing_files: 0, check: [], checks: 0 }, rows: before })
    for (const [name, count] of Object.entries(before)) if (count > 0) seen.add(name)
  }
  console.log('empty in the demo data:', Object.keys(await counts(courses[0]?.id ?? 0)).filter((name) => !seen.has(name)).join(' '))
  expect(gradeTables.every((name) => seen.has(name))).toBe(true)
})
