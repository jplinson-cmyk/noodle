import { beforeEach, expect, test } from 'vitest'
import { record as did } from '../../server/core/completion.ts'
import { addManualItem, itemFor, record, saveCategory, updateItem } from '../../server/core/gradebook.ts'
import type { ResetForm } from '../../shared/courses.ts'
import { inDays, makeScene, reset, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const run = (choices: Partial<ResetForm>, confirmation = s.course.code) => s.t.as(s.teacher).courses.reset({ courseId: s.courseId, choices: reset(choices), confirmation })
const check = (choices: Partial<ResetForm>) => s.t.as(s.teacher).courses.checkReset({ courseId: s.courseId, ...reset(choices) })

test('a reset deletes only what was chosen, and only here', async () => {
  const { t, student, teacher, courseId } = s
  const elsewhere = await t.make.course()
  await t.make.enrolment({ course_id: elsewhere.id, user_id: student.id })
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay', completion_rule: 'manual' })
  const other = await t.make.assignment({ course_id: elsewhere.id, completion_rule: 'manual' })
  for (const activity of [essay, other]) {
    await t.make.submission({ activity_id: activity.id, user_id: student.id })
    await record(t.ctx, await itemFor(t.ctx, activity), student.id, 50)
    await did(t.ctx, activity, student.id, 'manual')
  }
  await t.make.calendarEvent({ type: 'course', course_id: courseId, user_id: teacher.id })
  const group = await t.make.groupOf(s.course, [student])

  expect(await t.as(teacher).courses.resetForm({ courseId })).toEqual({
    code: 'BIO-101',
    title: 'Marine Biology',
    students: 1,
    types: [{ value: 'assignment', label: 'Assignment' }],
    parts: expect.arrayContaining([
      expect.objectContaining({ value: 'completion' }),
      expect.objectContaining({ value: 'grades' }),
      expect.objectContaining({ value: 'grade_items' }),
    ]),
  })
  const choices = { types: ['assignment'], parts: ['grades', 'completion'], roles: ['student' as const], starts_at: '2031-02-03T00:00' }
  await check(choices)
  await expect(run(choices, 'wrong')).rejects.toMatchObject(wrong({ confirmation: expect.any(String) }))
  expect(await t.db.selectFrom('submissions').select('id').execute()).toHaveLength(2)

  const result = await run(choices)
  expect(result.map((step) => step.done)).toEqual(result.map(() => true))
  expect(result.map((step) => step.label)).toEqual(expect.arrayContaining(['Course dates', 'Assignment', 'Completion', 'Enrolments']))
  expect(await t.db.selectFrom('submissions').select('activity_id').execute()).toEqual([{ activity_id: other.id }])
  expect(await t.db.selectFrom('activity_completions').select('activity_id').execute()).toEqual([{ activity_id: other.id }])
  expect((await t.db.selectFrom('grades').innerJoin('grade_items', 'grade_items.id', 'grade_item_id').select('course_id').execute()).map((row) => row.course_id)).toEqual([
    elsewhere.id,
  ])
  expect((await s.read()).starts_at).toEqual(new Date('2031-02-03'))
  expect(await s.enrolmentOf(student)).toMatchObject({ ended_at: expect.any(Date), completed_at: null })
  expect(await s.enrolmentOf(teacher)).toMatchObject({ ended_at: null })
  expect(await t.db.selectFrom('group_members').selectAll().where('group_id', '=', group.id).execute()).toEqual([])
  // This was not chosen.
  expect(await t.db.selectFrom('calendar_events').select('id').execute()).toHaveLength(1)
  expect(await t.db.selectFrom('activities').select('id').where('id', '=', essay.id).where('deleted_at', 'is', null).execute()).toHaveLength(1)
  expect(await s.log()).toContain('course.reset')
})

test('it deletes the events of the course, and nobody else’s', async () => {
  const { t, teacher, courseId } = s
  await t.make.calendarEvent({ type: 'course', course_id: courseId, user_id: teacher.id })
  const own = await t.make.calendarEvent({ user_id: teacher.id })
  expect(await run({ events: true })).toEqual([{ label: 'Course events', done: true }])
  expect(await t.db.selectFrom('calendar_events').select('id').execute()).toEqual([{ id: own.id }])
})

test('it deletes grade items added by hand and categories, not the items of activities', async () => {
  const { t, courseId } = s
  const essay = await itemFor(t.ctx, await t.make.assignment({ course_id: courseId }))
  const outer = await saveCategory(t.ctx, courseId, { name: 'Outer' })
  const inner = await saveCategory(t.ctx, courseId, { name: 'Inner', parent_id: outer.id })
  await updateItem(t.ctx, essay, { category_id: inner.id })
  await addManualItem(t.ctx, courseId, { title: 'Attendance', category_id: inner.id })
  const result = await run({ parts: ['grade_items'] })
  expect(result).toEqual([{ label: expect.any(String), done: true }])
  const items = await t.db.selectFrom('grade_items').select(['id', 'category_id']).where('course_id', '=', courseId).where('deleted_at', 'is', null).execute()
  expect(items).toEqual([{ id: essay.id, category_id: null }])
  expect(await t.db.selectFrom('grade_categories').select('name').where('course_id', '=', courseId).where('parent_id', 'is not', null).execute()).toEqual([])
})

test('something has to be chosen, teachers are no choice, and the dates have to fit', async () => {
  const issue = (path: string[]) => ({ code: 'BAD_REQUEST', cause: { issues: [expect.objectContaining({ path })] } })
  await expect(check({})).rejects.toMatchObject(issue([]))
  await expect(run({})).rejects.toMatchObject(issue(['choices']))
  await expect(check({ roles: ['teacher'] as never })).rejects.toMatchObject(issue(['roles', '0'].map((part) => (part === '0' ? 0 : part)) as never))
  await s.change({ ends_at: new Date('2030-01-01') })
  await expect(check({ starts_at: '2031-01-01T00:00' })).rejects.toMatchObject(wrong({ ends_at: expect.stringContaining('2030') }))
  await expect(run({ starts_at: '2031-01-01T00:00' })).rejects.toMatchObject(wrong({ ends_at: expect.any(String) }))
  await check({ starts_at: '2031-01-01T00:00', ends_at: '2032-01-01T00:00' })
  // A course that ends before it starts does not stop the rest.
  await s.change({ starts_at: inDays(400), ends_at: inDays(300) })
  await check({ events: true })
})

test('assistants can go while the students stay', async () => {
  const assistant = await s.t.make.assistant(s.course)
  await run({ roles: ['assistant'] })
  expect((await s.enrolmentOf(assistant))?.ended_at).not.toBeNull()
  expect((await s.enrolmentOf(s.student))?.ended_at).toBeNull()
})
