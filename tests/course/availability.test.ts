import { beforeEach, expect, test } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import * as availability from '../../server/core/availability.ts'
import { record } from '../../server/core/completion.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { addMembers } from '../../server/core/groups.ts'
import { type ActivityState, type Restriction, restrictionSet } from '../../shared/course.ts'
import { date, inSeconds, makeScene, queries, rules, type Scene, waitsFor } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const restricted = (...conditions: Parameters<typeof rules>) => s.activity({ availability: rules(...conditions) })

test('without restrictions everything is open', async () => {
  for (const item of [await s.activity(), s.section]) expect(await s.check(item)).toEqual({ open: true, shown: true, reasons: [] })
})

test('a date opens and closes at the exact moment', async () => {
  await s.t.at('2026-03-01 09:00')
  const [from, until] = [await restricted([date('from', 60)]), await restricted([date('until', 60)])]
  expect(await s.check(from)).toMatchObject({ open: false, reasons: [expect.stringMatching(/^Available from /)] })
  expect((await s.check(until)).open).toBe(true)

  await s.t.at('2026-03-01 09:01')
  expect((await s.check(from)).open).toBe(true)
  expect((await s.check(until)).open).toBe(false)
})

test('an activity waits for another one and opens in the same request', async () => {
  const first = await s.activity({ title: 'Read this', completion_rule: 'manual' })
  const [second, reverse] = [await restricted([waitsFor(first.id)]), await restricted([waitsFor(first.id, 'incomplete')])]
  const ctx = s.as(s.student)
  const open = async (activity: Activity) => (await availability.check(ctx, activity, s.student.id)).open

  expect(await availability.check(ctx, second, s.student.id)).toEqual({ open: false, shown: true, reasons: ['The activity Read this is marked complete'] })
  expect(await open(reverse)).toBe(true)
  await record(ctx, first, s.student.id, 'manual')
  expect(await open(second)).toBe(true)
  expect(await open(reverse)).toBe(false)
})

test('the closed eye hides an activity and gives no reason', async () => {
  const first = await s.activity({ completion_rule: 'manual' })
  const hidden = await restricted([date('from', 86_400), { ...waitsFor(first.id), show: false }])
  const hiddenIds = () => availability.hiddenIds(s.as(s.student), s.student.id)

  expect(await s.check(hidden)).toEqual({ open: false, shown: false, reasons: [] })
  expect(await hiddenIds()).toEqual([hidden.id])

  // Only the open-eyed condition is left, so it shows again, still closed.
  await record(s.as(s.student), first, s.student.id, 'manual')
  expect(await s.check(hidden)).toMatchObject({ open: false, shown: true })
  expect(await hiddenIds()).toEqual([])
  expect(await availability.closedIds(s.as(s.student), s.student.id)).toEqual([hidden.id])
})

test('any, must not and sets inside sets', async () => {
  const [past, future] = [date('from', -86_400), date('from', 86_400)]
  const inner = (must: boolean, match: 'all' | 'any', ...conditions: (typeof past)[]) => ({ type: 'set', ...rules(conditions, { must, match }) }) as Restriction
  const cases: [string, Parameters<typeof rules>[0], boolean, 'all' | 'any', boolean][] = [
    ['all', [past, future], true, 'all', false],
    ['any', [past, future], true, 'any', true],
    ['any of none', [future, future], true, 'any', false],
    ['not all', [past, future], false, 'all', true],
    ['not all when all are true', [past, past], false, 'all', false],
    ['not any', [past, future], false, 'any', false],
    ['not any when none is true', [future, future], false, 'any', true],
    ['any inside all', [past, inner(true, 'any', past, future)], true, 'all', true],
    ['not inside all', [past, inner(false, 'any', past, future)], true, 'all', false],
    ['not inside not', [inner(false, 'all', past)], false, 'all', true],
  ]
  for (const [name, conditions, must, match, open] of cases) {
    expect((await s.check(await restricted(conditions, { must, match }))).open, name).toBe(open)
  }
  // One eye decides for the whole set when a single condition is enough.
  for (const show of [true, false]) expect((await s.check(await restricted([future, future], { match: 'any', show }))).shown).toBe(show)
})

test('grades count from the minimum to just under the maximum, and only once released', async () => {
  const essay = await s.activity({ type: 'assignment', title: 'Essay' })
  const staff = () => s.as(s.teacher)
  const item = await gradebook.itemFor(staff(), essay)
  const update = (values: gradebook.ItemData) => gradebook.updateItem(staff(), item, values)
  const mark = async (points: number) => gradebook.record(staff(), await gradebook.findItem(staff(), item.id), s.student.id, points)
  await update({ max_points: 20, pass_points: 10, is_visible: false })
  const between = await restricted([{ type: 'grade', item: item.id, min: 50, max: 80 }])
  const passed = await restricted([waitsFor(essay.id, 'passed')])
  const failed = await restricted([waitsFor(essay.id, 'failed')])
  const total = await restricted([{ type: 'grade', item: 'total', min: 50, max: null }])
  const open = () => Promise.all([between, passed, failed, total].map(async (activity) => (await s.check(activity)).open))

  await mark(10)
  expect(await open(), 'a hidden mark must not open or explain anything').toEqual([false, false, false, false])
  await update({ is_visible: true })
  expect(await open()).toEqual([true, true, false, true])
  await mark(16)
  expect(await s.check(between)).toEqual({ open: false, shown: true, reasons: ['You have a grade from 50% to under 80% in Essay'] })
  await mark(9)
  expect(await open()).toEqual([false, false, true, false])
})

test('groups, groupings and profile fields', async () => {
  const [red, blue] = [await s.make.group({ course_id: s.course.id, name: 'Red' }), await s.make.group({ course_id: s.course.id, name: 'Blue' })]
  const grouping = await s.make.grouping({ course_id: s.course.id })
  await s.make.groupingGroup({ grouping_id: grouping.id, group_id: red.id })
  await s.db.updateTable('users').set({ email: 'pat@school.example' }).where('id', '=', s.student.id).execute()
  const inRed = [
    await restricted([{ type: 'group', group_id: red.id }]),
    await restricted([{ type: 'group', group_id: null }]),
    await restricted([{ type: 'grouping', grouping_id: grouping.id }]),
  ]
  const blueOnly = await restricted([{ type: 'group', group_id: blue.id }])
  const school = await restricted([{ type: 'profile', field: 'email', operator: 'ends', value: '@School.example' }])

  for (const activity of inRed) expect((await s.check(activity)).open).toBe(false)
  expect((await s.check(school)).open).toBe(true)
  await addMembers(s.as(s.teacher), red, [s.student.id])
  for (const activity of inRed) expect((await s.check(activity)).open).toBe(true)
  expect(await s.check(blueOnly)).toEqual({ open: false, shown: true, reasons: ['You belong to Blue'] })

  // A group that keeps its members to itself keeps its name too, but not from staff.
  await s.db.updateTable('groups').set({ visibility: 'members' }).where('id', '=', blue.id).execute()
  expect((await s.check(blueOnly)).reasons).toEqual(['You belong to a certain group'])
  expect((await s.check(blueOnly, s.teacher)).reasons).toEqual(['You belong to Blue'])
})

test('something deleted keeps people out whichever way it was asked', async () => {
  const gone = await s.activity({ completion_rule: 'manual' })
  const [must, mustNot] = [await restricted([waitsFor(gone.id)]), await restricted([waitsFor(gone.id)], { must: false })]
  await s.change('activities', gone.id, { deleted_at: new Date() })
  expect(await s.check(must)).toMatchObject({ open: false, reasons: [expect.stringContaining('(a deleted activity)')] })
  expect((await s.check(mustNot)).open).toBe(false)
})

test('the title of an activity this student may not know is not given away', async () => {
  const about = async (id: number) => s.check(await restricted([waitsFor(id)]))
  const red = await s.make.group({ course_id: s.course.id })
  const eyeOff = await s.activity({ title: 'Secret exam', completion_rule: 'manual', is_visible: false })
  const forRed = await s.activity({ title: 'Secret exam', completion_rule: 'manual', availability: rules([{ type: 'group', group_id: red.id, show: false }]) })
  const inner = await s.insideOf(await s.activity({ type: 'subsection', is_visible: false }))
  const deep = await s.activity({ title: 'Secret exam', completion_rule: 'manual', section_id: inner.id })
  for (const target of [eyeOff, forRed, deep]) expect((await about(target.id)).reasons).toEqual(['The activity another activity is marked complete'])

  const seenByStaff = await s.check(await restricted([waitsFor(eyeOff.id)]), s.teacher)
  expect(seenByStaff.reasons).toEqual(['The activity Secret exam is marked complete'])

  const item = await s.make.gradeItem({ course_id: s.course.id, activity_id: forRed.id })
  const { reasons } = await s.check(await restricted([{ type: 'grade', item: item.id, min: 50, max: null }]))
  expect(reasons).toEqual(['You have a grade of at least 50% in another activity'])

  // Two that wait for each other still answer, and an open eye keeps the title.
  const one = await s.activity({ title: 'One', completion_rule: 'manual' })
  const two = await s.activity({ title: 'Two', completion_rule: 'manual', availability: rules([waitsFor(one.id)]) })
  const both = await s.change('activities', one.id, { availability: rules([waitsFor(two.id)]) })
  expect((await s.check(both)).reasons).toEqual(['The activity Two is marked complete'])
})

test('a closed section closes what is inside, even in a subsection', async () => {
  const inside = await s.activity()
  const subsection = await s.activity({ type: 'subsection' })
  const inner = await s.insideOf(subsection)
  const deep = await s.activity({ section_id: inner.id })
  for (const item of [inside, inner, deep]) expect((await s.check(item)).open).toBe(true)

  await s.change('sections', s.section.id, { availability: rules([date('from', 86_400)]) })
  expect(await s.check(s.section)).toMatchObject({ open: false, shown: true })
  for (const item of [inside, inner, deep]) expect(await s.check(item)).toEqual({ open: false, shown: false, reasons: [] })
  expect(new Set(await availability.closedIds(s.as(s.student), s.student.id))).toEqual(new Set([inside.id, subsection.id, deep.id]))
})

test('staff always get in and see every restriction', async () => {
  const activity = await restricted([{ ...date('from', 86_400), show: false }, date('until', 7 * 86_400)])
  for (const person of [s.teacher, await s.make.assistant(s.course), await s.make.administrator()]) {
    const { open, shown, reasons } = await s.check(activity, person)
    expect([open, shown, reasons.length]).toEqual([true, true, 2])
  }
  expect(await availability.closedIds(s.as(s.teacher), s.teacher.id)).toEqual([])
})

test('an answer about many people asks as much as an answer about one', async () => {
  const first = await s.activity({ completion_rule: 'manual' })
  await restricted([waitsFor(first.id)])
  const people = [s.student.id]
  const count = () =>
    queries(s.db, async (db) => {
      const { activities, state } = await availability.rulesFor({ ...s.as(s.teacher), db }, [s.course.id], people)
      for (const activity of activities) for (const id of people) state(activity, id)
    })
  const few = await count()
  for (let n = 0; n < 10; n++) {
    await restricted([waitsFor(first.id)])
    people.push((await s.make.student(s.course)).id)
  }
  expect(await count()).toBe(few)
})

// ---- The state on a date. Times are seconds from now; 0 is the exact moment.

type Situation = { is: ActivityState; course?: object; section?: object; activity?: object; extension?: number }
const situations: Record<string, Situation> = {
  'no dates': { is: 'open' },
  'course not published': { is: 'hidden', course: { is_published: false } },
  'a second before the course starts': { is: 'hidden', course: { starts_at: 1 } },
  'exactly at the course start': { is: 'open', course: { starts_at: 0 } },
  'a second before the course ends': { is: 'open', course: { ends_at: 1 } },
  'exactly at the course end': { is: 'closed', course: { ends_at: 0 } },
  'course ended before the activity opened': { is: 'not_yet_open', course: { ends_at: -1 }, activity: { opens_at: 60 } },
  'section hidden': { is: 'hidden', section: { is_visible: false } },
  'activity hidden': { is: 'hidden', activity: { is_visible: false } },
  'hidden and not open yet': { is: 'hidden', activity: { is_visible: false, opens_at: 60 } },
  'a second before it opens': { is: 'not_yet_open', activity: { opens_at: 1 } },
  'exactly at opening': { is: 'open', activity: { opens_at: 0 } },
  'late but not closed': { is: 'open', activity: { due_at: -60, closes_at: 1 } },
  'late and never closes': { is: 'open', activity: { due_at: -60 } },
  'exactly at closing': { is: 'closed', activity: { closes_at: 0 } },
  'extended past closing': { is: 'open', activity: { closes_at: -60 }, extension: 1 },
  'extension ends exactly now': { is: 'closed', activity: { closes_at: -60 }, extension: 0 },
  'an extension never closes it early': { is: 'open', activity: { closes_at: 60 }, extension: -1 },
  'an extension does not beat the course end': { is: 'closed', course: { ends_at: 0 }, activity: { closes_at: -60 }, extension: 60 },
  'an extension does not open it early': { is: 'not_yet_open', activity: { opens_at: 60 }, extension: 120 },
}
const dated = (values: object = {}) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'number' ? inSeconds(value) : value]))

/** state() and the two conditions for queries have to agree. */
async function expectState(is: ActivityState, activity: Activity, user: Scene['student'], also = true) {
  const ctx = s.as(user)
  expect(await availability.state(ctx, activity, user.id)).toBe(is)
  const finds = async (where: Awaited<ReturnType<typeof availability.visibleTo>>) =>
    (await s.db.selectFrom('activities').select('id').where('id', '=', activity.id).where(where).executeTakeFirst()) !== undefined
  if (also) expect(await finds(await availability.visibleTo(ctx, user)), 'visibleTo disagrees').toBe(is !== 'hidden')
  if (also) expect(await finds(await availability.openTo(ctx, user.id)), 'openTo disagrees').toBe(is === 'open')
  return finds
}

test.each(Object.entries(situations))('%s', async (_, { is, course, section, activity, extension }) => {
  await s.t.at('2026-03-01 09:00')
  await s.change('courses', s.course.id, dated(course))
  await s.change('sections', s.section.id, { ...section })
  const subject = await s.activity({ type: 'assignment', ...dated(activity) })
  if (extension !== undefined) await s.make.submission({ activity_id: subject.id, user_id: s.student.id, extended_until: inSeconds(extension) })

  const finds = await expectState(is, subject, s.student)
  for (const person of [await s.make.assistant(s.course), await s.make.manager()]) {
    expect(await finds(await availability.visibleTo(s.as(person), person))).toBe(true)
  }
})

test("only the student's own current extension counts", async () => {
  const activity = await s.activity({ type: 'assignment', closes_at: inSeconds(-60) })
  const extended_until = inSeconds(86_400)
  await s.make.submission({ activity_id: activity.id, extended_until })
  await expectState('closed', activity, s.student)
  await s.make.submission({ activity_id: activity.id, user_id: s.student.id, number: 1, extended_until })
  await expectState('open', activity, s.student)
  await s.make.submission({ activity_id: activity.id, user_id: s.student.id, number: 2 })
  await expectState('closed', activity, s.student)
})

test('own dates of a person go before those of their group', async () => {
  const activity = await s.activity({ type: 'assignment', closes_at: inSeconds(-60) })
  const mate = await s.make.student(s.course)
  await s.make.assignmentOverride({ activity_id: activity.id, user_id: s.student.id, group_id: null, closes_at: inSeconds(60) })
  await expectState('open', activity, s.student)
  await expectState('closed', activity, mate)

  const group = await s.make.groupOf(s.course, [mate, s.student])
  await s.make.assignmentOverride({ activity_id: activity.id, user_id: null, group_id: group.id, closes_at: inSeconds(-30) })
  await expectState('closed', activity, mate)
  await expectState('open', activity, s.student)
})

test('people outside the course get nothing', async () => {
  const activity = await s.activity()
  const elsewhere = await s.make.course()
  const [formerStudent, formerTeacher] = [await s.make.student(s.course), await s.make.teacher(s.course)]
  await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', 'in', [formerStudent.id, formerTeacher.id]).execute()
  for (const person of [await s.make.user(), await s.make.student(elsewhere), await s.make.teacher(elsewhere), formerStudent, formerTeacher]) {
    await expectState('hidden', activity, person)
  }
})

test('deleted activities and courses disappear for everyone', async () => {
  const activity = await s.activity()
  const everyone = [s.student, s.teacher, await s.make.administrator()]
  await s.change('activities', activity.id, { deleted_at: new Date() })
  for (const person of everyone) await expectState('hidden', activity, person)
  await s.change('activities', activity.id, { deleted_at: null })
  await s.change('courses', s.course.id, { deleted_at: new Date() })
  for (const person of everyone) await expectState('hidden', activity, person)
  await s.change('courses', s.course.id, { deleted_at: null })
  await expectState('open', activity, s.student)
})

test('staff get the state their students see', async () => {
  const activity = await s.activity({ opens_at: inSeconds(60) })
  await expectState('not_yet_open', activity, s.teacher, false)
  await s.change('activities', activity.id, { is_visible: false })
  await expectState('hidden', activity, s.teacher, false)
})

// ---- The editor

test('nothing of another course nor the activity itself can be used', async () => {
  const activity = await s.activity({ completion_rule: 'manual' })
  const foreign = await s.make.activity({ completion_rule: 'manual' })
  const group = await s.make.group()
  const save = async (condition: object) => availability.cleanRestrictions(s.as(s.teacher), s.course.id, restrictionSet.parse({ conditions: [condition] }), activity.id)
  for (const bad of [
    { type: 'completion', activity_id: String(foreign.id), state: 'complete' },
    { type: 'completion', activity_id: String(activity.id), state: 'complete' },
    { type: 'group', group_id: String(group.id) },
    { type: 'group', group_id: 'x' },
    { type: 'date', direction: 'from', at: 'tomorrow' },
    { type: 'date', direction: 'from', at: '2030-02-30T09:00' },
    { type: 'grade', item: 'total', min: '90', max: '10' },
    { type: 'script', code: 'x' },
    { type: 'set', must: true, match: 'all', conditions: [] },
  ]) {
    await expect(save(bad), JSON.stringify(bad)).rejects.toThrow()
  }
  const own = await s.activity()
  expect(await save({ type: 'completion', activity_id: String(own.id), state: 'complete' })).toEqual(rules([waitsFor(own.id)]))
})

test("the times of a restriction are the reader's own", async () => {
  const ctx = s.as({ ...s.teacher, timezone: 'Asia/Dhaka' })
  const typed = rules([{ type: 'set', ...rules([{ type: 'date', direction: 'from', at: '2030-01-01T09:00' }]) }])
  const stored = await availability.cleanRestrictions(ctx, s.course.id, typed)
  expect(stored).toEqual(rules([{ type: 'set', ...rules([{ type: 'date', direction: 'from', at: '2030-01-01T03:00:00Z' }]) }]))
  expect(await availability.restrictionsForForm(ctx, stored)).toEqual(typed)
  expect(await availability.cleanRestrictions(ctx, s.course.id, rules([]))).toBeNull()
})

test('the lists of the editor follow the course page', async () => {
  const outside = await s.activity({ title: 'Outside' })
  const holder = await s.activity({ title: 'Extra practice', type: 'subsection' })
  await s.activity({ title: 'Inside', section_id: (await s.insideOf(holder)).id })
  const choices = await availability.restrictionChoices(s.as(s.teacher), s.course, outside.id)
  expect(choices.activities.map(({ section, activities }) => [section, activities.map((one) => one.title)])).toEqual([
    ['Week one', ['Extra practice']],
    ['Extra practice', ['Inside']],
  ])
  expect(choices.types.map((type) => type.type)).toEqual(['completion', 'date', 'grade', 'profile', 'set'])
})

test('a copy points at the copies, and keeps people out where there is none', async () => {
  const inGroups = (id: number) =>
    ({
      type: 'set',
      ...rules([
        { type: 'group', group_id: id },
        { type: 'group', group_id: null },
      ]),
    }) as Restriction
  const set = rules([waitsFor(1), waitsFor(2), { type: 'grade', item: 'total', min: 1, max: null }, inGroups(3)])
  const ids = { activities: new Map([[1, 11]]), items: new Map(), groups: new Map([[3, 33]]), groupings: new Map() }
  const copied = rules([waitsFor(11), waitsFor(0), { type: 'grade', item: 'total', min: 1, max: null }, inGroups(33)])
  expect(availability.remapRestrictions(set, ids)).toEqual(copied)
  expect((await s.check(await restricted([waitsFor(0)]))).open).toBe(false)
})
