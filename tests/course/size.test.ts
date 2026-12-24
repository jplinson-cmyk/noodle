import { expect, test } from 'vitest'
import * as availability from '../../server/core/availability.ts'
import * as completion from '../../server/core/completion.ts'
import * as groups from '../../server/core/groups.ts'
import { contents, neighbours } from '../../server/core/outline.ts'
import type { Db } from '../../server/db/client.ts'
import { date, inSeconds, makeScene, queries, rules, waitsFor } from './scene.ts'

/** A course of 100 activities and 300 students: every answer in a few queries, and quickly. */
test('a large course asks the database a few questions, whatever its size', { timeout: 60_000 }, async () => {
  const s = await makeScene()
  const now = new Date()
  const people = await s.db
    .insertInto('users')
    .values(Array.from({ length: 300 }, (_, n) => ({ name: `Student ${n}`, email: `student${n}@example.org`, password: 'x', created_at: now, updated_at: now })))
    .returning('id')
    .execute()
  const ids = people.map((person) => person.id)
  await s.db
    .insertInto('enrolments')
    .values(ids.map((user_id) => ({ course_id: s.course.id, user_id, role: 'student', created_at: now, updated_at: now })))
    .execute()
  const red = await s.make.groupOf(s.course, people.slice(0, 150))

  const first = await s.activity({ type: 'assignment', completion_rule: 'manual' })
  const availabilities = [
    null,
    rules([waitsFor(first.id)]),
    rules([{ type: 'group', group_id: red.id }, date('from', -60)]),
    rules([{ type: 'grade', item: 'total', min: 0, max: null }], { must: false }),
  ]
  const more = Array.from({ length: 99 }, (_, n) => ({
    ...{ course_id: s.course.id, section_id: s.section.id, type: 'link', title: `Activity ${n}`, position: n + 10, completion_rule: 'manual', group_mode: 'separate' },
    ...{ closes_at: inSeconds(3600), availability: JSON.stringify(availabilities[n % 4]), created_at: now, updated_at: now },
  }))
  await s.db.insertInto('activities').values(more).execute()
  await completion.record(s.as(s.teacher), first, ids, 'manual')

  const [student] = people as [{ id: number }]
  const asStudent = (db: Db) => ({ ...s.as({ ...s.student, ...student }), db })
  const asTeacher = (db: Db) => ({ ...s.as(s.teacher), db })
  const course = await s.db.selectFrom('courses').selectAll().where('id', '=', s.course.id).executeTakeFirstOrThrow()
  const activity = await s.db.selectFrom('activities').selectAll().where('title', '=', 'Activity 5').executeTakeFirstOrThrow()

  const work: Record<string, [most: number, work: (db: Db) => Promise<unknown>]> = {
    'the course page of a student': [20, (db) => contents(asStudent(db), course)],
    'the previous and the next activity': [20, (db) => neighbours(asStudent(db), course, activity.id)],
    'the state of everything for everyone': [
      16,
      async (db) => {
        const { activities, state } = await availability.rulesFor(asTeacher(db), [course.id], ids)
        expect(activities).toHaveLength(100)
        for (const one of activities) for (const id of ids) state(one, id)
      },
    ],
    'what is hidden from a student': [18, async (db) => availability.visibleTo(asStudent(db), { id: student.id, site_role: 'member' })],
    'progress in the course': [18, (db) => completion.progress(asStudent(db), [course.id], student.id)],
    'something everyone did': [25, (db) => completion.record(asTeacher(db), { ...activity, completion_rule: 'manual' }, ids, 'manual')],
    'the course looked at again for everyone': [20, (db) => completion.evaluateAll(asTeacher(db), course.id)],
    'the report': [6, (db) => completion.conditions(asTeacher(db), course, ids)],
    'the people of one group': [
      8,
      async (db) =>
        db
          .selectFrom('users')
          .select('id')
          .where(await groups.limit(asStudent(db), activity, 'users.id'))
          .execute(),
    ],
  }
  for (const [name, [most, run]] of Object.entries(work)) {
    const start = performance.now()
    const asked = await queries(s.db, run)
    const took = Math.round(performance.now() - start)
    console.log(`${name}: ${asked} queries, ${took} ms`)
    expect(asked, name).toBeLessThanOrEqual(most)
    expect(took, name).toBeLessThan(3000)
  }
})
