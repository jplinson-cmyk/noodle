import { beforeEach, expect, test } from 'vitest'
import type { Activity, Section } from '../../server/core/activities.ts'
import * as outline from '../../server/core/outline.ts'
import { sectionTitle } from '../../shared/course.ts'
import { date, inSeconds, makeScene, queries, rules, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const staff = () => s.as(s.teacher)
const sections = () =>
  s.db
    .selectFrom('sections')
    .selectAll()
    .where('course_id', '=', s.course.id)
    .where('parent_activity_id', 'is', null)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')
    .execute()
const names = async () => (await sections()).map((section) => sectionTitle(section, s.course, 'UTC'))
const titles = async (section: Section) =>
  (await s.db.selectFrom('activities').select('title').where('section_id', '=', section.id).where('deleted_at', 'is', null).orderBy('position').execute()).map((row) => row.title)
const fresh = (activity: Activity) => s.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
const freshSection = (section: Section) => s.db.selectFrom('sections').selectAll().where('id', '=', section.id).executeTakeFirstOrThrow()

test('a new course has General and numbered sections that follow their place', async () => {
  await s.db.deleteFrom('sections').execute()
  await outline.beginOutline(staff(), s.course.id, 3)
  expect(await names()).toEqual(['General', 'Section 1', 'Section 2', 'Section 3'])
  const [general, first, second] = (await sections()) as [Section, Section, Section]
  await outline.changeSection(staff(), second, { title: 'Reefs' })

  await outline.placeSection(staff(), second, 0)
  expect(await names()).toEqual(['General', 'Reefs', 'Section 2', 'Section 3'])

  // General never moves, is never hidden and never goes away.
  await outline.placeSection(staff(), general, 2)
  await outline.moveSection(staff(), general, 1)
  expect(await outline.deleteSection(staff(), general)).toBe(false)
  await expect(outline.changeSection(staff(), general, { is_visible: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(outline.duplicateSection(staff(), general)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await names()).toEqual(['General', 'Reefs', 'Section 2', 'Section 3'])

  // The gap a deleted section leaves is closed.
  expect(await outline.deleteSection(staff(), first)).toBe(true)
  expect((await sections()).map((section) => section.position)).toEqual([0, 1, 2])
  const added = await outline.addSection(staff(), s.course.id, 1)
  expect(added.position).toBe(1)
  expect(await names()).toEqual(['General', 'Section 1', 'Reefs', 'Section 3'])
  await outline.addSection(staff(), s.course.id)
  expect(await names()).toEqual(['General', 'Section 1', 'Reefs', 'Section 3', 'Section 4'])
})

test('sections move up and down and stop at the ends', async () => {
  const second = await s.make.section({ course_id: s.course.id, title: 'Week two' })
  await outline.moveSection(staff(), second, -1)
  expect(await names()).toEqual(['Week two', 'Week one'])
  await outline.moveSection(staff(), second, -1)
  expect(await names()).toEqual(['Week two', 'Week one'])
  await outline.moveSection(staff(), second, 1)
  expect(await names()).toEqual(['Week one', 'Week two'])
})

test('sections that are added and moved at the same moment leave no gap and no double', async () => {
  const second = await s.make.section({ course_id: s.course.id, title: 'Week two' })
  await Promise.all([
    ...Array.from({ length: 6 }, () => outline.addSection(staff(), s.course.id, 1)),
    outline.moveSection(staff(), second, -1),
    outline.placeSection(staff(), s.section, 5),
  ])
  expect((await sections()).map((section) => section.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
})

test('activities move within and between sections', async () => {
  const [a, b] = [await s.activity(), await s.activity()]
  const second = await s.make.section({ course_id: s.course.id })
  const c = await s.activity({ section_id: second.id })
  const move = async (activity: Activity, step: 1 | -1) => outline.moveActivity(staff(), await fresh(activity), step)

  await move(a, 1)
  expect(await s.ids(s.section.id)).toEqual([b.id, a.id])
  await move(a, 1)
  expect([await s.ids(s.section.id), await s.ids(second.id)]).toEqual([[b.id], [a.id, c.id]])
  await move(c, 1)
  expect(await s.ids(second.id)).toEqual([a.id, c.id])
  await move(a, -1)
  expect([await s.ids(s.section.id), await s.ids(second.id)]).toEqual([[b.id, a.id], [c.id]])
  // Out of a subsection it goes only where somebody puts it.
  const inner = await s.insideOf(await s.activity({ type: 'subsection' }))
  const deep = await s.activity({ section_id: inner.id })
  await move(deep, 1)
  expect(await s.ids(inner.id)).toEqual([deep.id])
})

test('an activity is dropped into another section at a place, never into another course', async () => {
  const [a] = [await s.activity({ title: 'A' }), await s.activity({ title: 'B' }), await s.activity({ title: 'C' })]
  const second = await s.make.section({ course_id: s.course.id })
  for (const title of ['X', 'Y']) await s.activity({ title, section_id: second.id })
  const place = async (into: Section, position: number) => outline.placeActivity(staff(), await fresh(a), into, position)

  await place(s.section, 2)
  expect(await titles(s.section)).toEqual(['B', 'C', 'A'])
  await place(second, 1)
  expect([await titles(s.section), await titles(second)]).toEqual([
    ['B', 'C'],
    ['X', 'A', 'Y'],
  ])
  await expect(place(await s.make.section(), 0)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(place(await s.make.section({ course_id: s.course.id, deleted_at: new Date() }), 0)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await titles(second)).toEqual(['X', 'A', 'Y'])
})

test('a subsection holds activities but no other subsection, and is kept while something is in it', async () => {
  const reading = await s.activity({ title: 'Reading' })
  const [outer, other] = [await s.activity({ type: 'subsection', title: 'Extra' }), await s.activity({ type: 'subsection' })]
  const inner = await s.insideOf(outer)
  expect(await outline.placeActivity(staff(), reading, inner, 0)).toBe(true)
  expect(await outline.placeActivity(staff(), other, inner, 0)).toBe(false)
  expect((await fresh(other)).section_id).toBe(s.section.id)
  expect(await names()).toEqual(['Week one'])
  expect(await outline.deleteActivity(staff(), outer)).toBe(false)

  const seen = async () => (await outline.contents(s.as(s.student), s.course)).flatMap((section) => section.activities.map((one) => [one.title, one.subsection?.activities.length]))
  expect(await seen()).toEqual([
    ['Extra', 1],
    [other.title, 0],
  ])
  await s.change('activities', outer.id, { is_visible: false })
  expect(await seen()).toEqual([[other.title, 0]])
  await outline.deleteActivity(staff(), await fresh(reading))
  expect(await outline.deleteActivity(staff(), outer)).toBe(true)
})

// ---- Copies

test('a copy has the content but not the work, and stands after the original', async () => {
  const red = await s.make.group({ course_id: s.course.id })
  const original = await s.make.page(
    { course_id: s.course.id, section_id: s.section.id, title: 'Tides', completion_rule: 'viewed', availability: rules([{ type: 'group', group_id: red.id }]) },
    { body: 'About tides' },
  )
  const last = await s.activity({ title: 'Last' })
  await s.make.activityCompletion({ activity_id: original.id })

  const copy = await outline.duplicateActivity(staff(), original)
  expect(await s.ids(s.section.id)).toEqual([original.id, copy.id, last.id])
  expect(copy).toMatchObject({ title: 'Tides', completion_rule: 'viewed', availability: original.availability })
  await s.db.updateTable('pages').set({ body: 'Changed' }).where('activity_id', '=', copy.id).execute()
  expect(await s.db.selectFrom('pages').select('body').where('activity_id', '=', original.id).executeTakeFirst()).toEqual({ body: 'About tides' })
  expect(await s.done(copy.id)).toEqual([])
  expect(await s.audited('activity.created')).toEqual([{ title: 'Tides', copied_from: original.id }])
})

test('groups and restrictions stay behind when the copy goes to another course', async () => {
  const grouping = await s.make.grouping({ course_id: s.course.id })
  const original = await s.activity({ group_mode: 'separate', grouping_id: grouping.id, availability: rules([date('from', 60)]) })
  const elsewhere = await s.make.section()
  const copy = await outline.duplicateActivity(staff(), original, elsewhere)
  expect(copy).toMatchObject({ course_id: elsewhere.course_id, section_id: elsewhere.id, group_mode: 'none', grouping_id: null, availability: null })
})

test('a section is copied with everything in it that can be copied', async () => {
  const page = (title: string, section: Section, body = title) => s.make.page({ course_id: s.course.id, section_id: section.id, title }, { body })
  await page('Tides', s.section)
  const inside = await s.insideOf(await s.activity({ type: 'subsection', title: 'Extra practice' }))
  await page('Currents', inside, 'Deep water')
  await s.activity({ type: 'gone_exam', title: 'Tide tables' })
  await s.activity({ type: 'gone', title: 'Dunes', section_id: inside.id })
  await s.make.section({ course_id: s.course.id, title: 'Week two' })
  await outline.changeSection(staff(), s.section, { is_highlighted: true })

  const copy = await outline.duplicateSection(staff(), s.section)
  expect(await names()).toEqual(['Week one', 'Week one', 'Week two'])
  expect((await sections())[1]?.id).toBe(copy.id)
  expect(copy.is_highlighted).toBe(false)
  expect(await titles(copy)).toEqual(['Tides', 'Extra practice'])
  const nest = await s.db.selectFrom('activities').selectAll().where('section_id', '=', copy.id).where('type', '=', 'subsection').executeTakeFirstOrThrow()
  const copied = await s.insideOf(nest)
  expect(copied.id).not.toBe(inside.id)
  expect(await titles(copied)).toEqual(['Currents'])
  const [currents] = await s.ids(copied.id)
  expect(
    await s.db
      .selectFrom('pages')
      .select('body')
      .where('activity_id', '=', currents as number)
      .executeTakeFirst(),
  ).toEqual({ body: 'Deep water' })
})

// ---- Deleting and coming back

test('only an empty section can be deleted, and it comes back at the end', async () => {
  const activity = await s.activity()
  await s.make.section({ course_id: s.course.id, title: 'Week two' })
  expect(await outline.deleteSection(staff(), s.section)).toBe(false)
  await outline.deleteActivity(staff(), activity)
  expect(await outline.deleteSection(staff(), s.section)).toBe(true)
  expect(await names()).toEqual(['Week two'])
  await outline.restoreSection(staff(), s.section)
  expect(await names()).toEqual(['Week two', 'Week one'])
})

test('a deleted activity comes back in its section, or in the first one', async () => {
  const [activity, stays] = [await s.activity({ title: 'Old reading' }), await s.activity()]
  const second = await s.make.section({ course_id: s.course.id })
  expect(await outline.deleteActivity(staff(), activity)).toBe(true)
  await outline.restoreActivity(staff(), await fresh(activity))
  expect(await s.ids(s.section.id)).toEqual([stays.id, activity.id])

  for (const one of [activity, stays]) await outline.deleteActivity(staff(), one)
  await outline.deleteSection(staff(), s.section)
  await outline.restoreActivity(staff(), await fresh(activity))
  expect(await s.ids(second.id)).toEqual([activity.id])
  expect(await s.audited('activity.deleted')).toHaveLength(3)
  expect(await s.audited('activity.restored')).toEqual([{ title: 'Old reading' }, { title: 'Old reading' }])
})

test('without any section left, the own section of the activity comes back too', async () => {
  const activity = await s.activity()
  await outline.deleteActivity(staff(), activity)
  await outline.deleteSection(staff(), s.section)
  await outline.restoreActivity(staff(), await fresh(activity))
  expect((await freshSection(s.section)).deleted_at).toBeNull()
  expect(await s.ids(s.section.id)).toEqual([activity.id])
})

test('an activity from a deleted subsection comes back outside it', async () => {
  const nest = await s.activity({ type: 'subsection' })
  const activity = await s.activity({ section_id: (await s.insideOf(nest)).id })
  await outline.deleteActivity(staff(), activity)
  expect(await outline.deleteActivity(staff(), nest)).toBe(true)
  await outline.restoreActivity(staff(), await fresh(activity))
  expect(await s.ids(s.section.id)).toEqual([activity.id])
})

test('an activity that holds work, posts or marks is kept', async () => {
  const [essay, draft, forum, quiz, marked, empty] = [
    await s.activity({ type: 'assignment' }),
    await s.activity({ type: 'assignment' }),
    await s.activity({ type: 'forum' }),
    await s.activity({ type: 'quiz' }),
    await s.activity({ type: 'assignment' }),
    await s.activity({ type: 'assignment' }),
  ]
  await s.make.submission({ activity_id: essay.id, status: 'submitted' })
  await s.make.submission({ activity_id: draft.id, status: 'draft' })
  await s.make.discussion({ activity_id: forum.id })
  await s.make.quizAttempt({ activity_id: quiz.id })
  const item = await s.db.selectFrom('grade_items').select('id').where('activity_id', '=', marked.id).executeTakeFirstOrThrow()
  await s.make.grade({ grade_item_id: item.id, user_id: s.student.id })
  for (const activity of [essay, draft, forum, quiz, marked]) expect(await outline.deleteActivity(staff(), activity), activity.type).toBe(false)
  expect(await outline.deleteActivity(staff(), empty)).toBe(true)
})

test('an activity without its add-on can be moved and hidden, not deleted or copied', async () => {
  const gone = await s.activity({ type: 'gone_exam', title: 'Tide tables' })
  const page = await s.activity()
  await outline.moveActivity(staff(), gone, 1)
  await outline.quickChange(staff(), gone, { is_visible: false })
  expect(await s.ids(s.section.id)).toEqual([page.id, gone.id])
  expect((await fresh(gone)).is_visible).toBe(false)
  expect(await outline.deleteActivity(staff(), gone)).toBe(false)
  await expect(outline.duplicateActivity(staff(), gone)).rejects.toThrow()
  expect(await s.ids(s.section.id)).toEqual([page.id, gone.id])
})

// ---- Small changes

test('names, the indent and the group mode are changed on the page', async () => {
  const activity = await s.activity({ type: 'forum', title: 'Old' })
  const change = async (values: outline.QuickChange) => outline.quickChange(staff(), await fresh(activity), values)
  expect((await change({ title: '  New  ' })).title).toBe('New')
  expect((await change({ title: ' ' })).title).toBe('New')
  expect((await change({ indent: -1 })).indent).toBe(0)
  expect((await change({ indent: 7 })).indent).toBe(5)
  expect((await change({ group_mode: 'separate' })).group_mode).toBe('separate')
  await s.change('courses', s.course.id, { group_mode_forced: true })
  await expect(change({ group_mode: 'none' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect(await s.audited('activity.updated')).toEqual([{ title: 'New' }, { title: 'New' }, { group_mode: 'separate' }])
})

test('only one section is highlighted', async () => {
  const second = await s.make.section({ course_id: s.course.id })
  for (const section of [s.section, second]) await outline.changeSection(staff(), section, { is_highlighted: true })
  expect((await sections()).map((section) => section.is_highlighted)).toEqual([false, true])
  await outline.changeSection(staff(), second, { is_highlighted: false })
  expect((await sections()).map((section) => section.is_highlighted)).toEqual([false, false])
})

// ---- What people see

test('students get no hint of hidden things, and staff see all of them', async () => {
  const later = date('from', 86_400)
  await s.activity({ title: 'Open reading' })
  await s.activity({ title: 'Secret quiz', is_visible: false })
  await s.activity({ title: 'Locked', availability: rules([later]) })
  await s.activity({ title: 'Eye closed', availability: rules([{ ...later, show: false }]) })
  const add = async (title: string, values: object) => {
    const section = await s.make.section({ course_id: s.course.id, title, ...values })
    await s.activity({ title: `In ${title}`, section_id: section.id })
  }
  await add('Secret week', { is_visible: false })
  await add('Locked week', { availability: rules([later]) })
  await add('Unknown week', { availability: rules([{ ...later, show: false }]) })

  const seen = async (user: Scene['student']) =>
    Object.fromEntries((await outline.contents(s.as(user), s.course)).map((section) => [section.title, section.activities.map((one) => one.title)]))
  expect(await seen(s.student)).toEqual({ 'Week one': ['Open reading', 'Locked'], 'Locked week': [] })
  expect(await seen(await s.make.assistant(s.course))).toEqual({
    'Week one': ['Open reading', 'Secret quiz', 'Locked', 'Eye closed'],
    'Secret week': ['In Secret week'],
    'Locked week': ['In Locked week'],
    'Unknown week': ['In Unknown week'],
  })
  expect(await outline.contents(s.as(null), s.course)).toEqual([])
})

test('an activity shows the own dates and the state of the reader', async () => {
  const activity = await s.activity({ type: 'assignment', closes_at: inSeconds(-60) })
  const extended_until = inSeconds(600)
  await s.make.submission({ activity_id: activity.id, user_id: s.student.id, extended_until })
  const mate = await s.make.student(s.course)
  const seen = async (user: Scene['student']) => (await outline.contents(s.as(user), s.course))[0]?.activities[0]
  expect(await seen(s.student)).toMatchObject({ state: 'open', extended_until })
  expect(await seen(mate)).toMatchObject({ state: 'closed', extended_until: null })
})

test('the buttons for the previous and the next activity skip what cannot be opened', async () => {
  const first = await s.activity()
  await s.activity({ type: 'label' })
  const late = await s.activity({ opens_at: inSeconds(600) })
  const quiz = await s.activity({ type: 'quiz', opens_at: inSeconds(600) })
  await s.activity({ availability: rules([date('from', 600)]) })
  const deep = await s.activity({ section_id: (await s.insideOf(await s.activity({ type: 'subsection' }))).id })
  const around = async (user: Scene['student'], id: number) => {
    const { previous, next } = await outline.neighbours(s.as(user), s.course, id)
    return [previous?.id, next?.id]
  }
  expect(await around(s.student, quiz.id)).toEqual([first.id, deep.id])
  expect(await around(s.student, first.id)).toEqual([undefined, quiz.id])
  expect(await around(s.student, deep.id)).toEqual([quiz.id, undefined])
  expect(await around(s.teacher, quiz.id)).toEqual([late.id, expect.any(Number)])
})

test('a longer course page asks no more', async () => {
  const count = (user: Scene['student']) => queries(s.db, (db) => outline.contents({ ...s.as(user), db }, s.course))
  const first = await s.activity({ type: 'assignment', availability: rules([date('from', -60)]) })
  await s.activity({ section_id: (await s.insideOf(await s.activity({ type: 'subsection' }))).id })
  const small = [await count(s.student), await count(s.teacher)]
  for (let n = 0; n < 3; n++) {
    const section = await s.make.section({ course_id: s.course.id })
    for (let m = 0; m < 4; m++)
      await s.activity({ section_id: section.id, availability: rules([{ type: 'completion', activity_id: first.id, state: 'incomplete' }, date('from', -60)]) })
  }
  const large = [await count(s.student), await count(s.teacher)]
  // One more for the first restriction that asks for a completion, and one for the marks that can come with it.
  for (const [index, asked] of large.entries()) expect(asked).toBeLessThanOrEqual((small[index] ?? 0) + 4)
  for (let n = 0; n < 5; n++) await s.activity({ availability: rules([{ type: 'completion', activity_id: first.id, state: 'incomplete' }]) })
  expect([await count(s.student), await count(s.teacher)]).toEqual(large)
})
