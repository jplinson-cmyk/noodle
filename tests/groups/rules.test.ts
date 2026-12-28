import { expect, test } from 'vitest'
import * as groups from '../../server/core/groups.ts'
import { type AutoCreateOptions, groupName, planGroups } from '../../server/core/groups.ts'
import { makeClass, type User } from '../people/class.ts'

test('only people in the course join, and they leave with their enrolment', async () => {
  const { t, course, as, teacher, student, outsider, enrolmentOf, courseId } = await makeClass()
  const red = await t.make.group({ course_id: courseId, name: 'Red' })
  const gone = await t.make.student(course)
  await t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', gone.id).execute()
  const api = t.as(teacher).groups
  expect(await api.addMembers({ courseId, groupId: red.id, people: [student.id, outsider.id, gone.id] })).toBe(1)
  // Twice does no harm, and is no second line in the log.
  expect(await api.addMembers({ courseId, groupId: red.id, people: [student.id] })).toBe(0)
  const inside = () => t.db.selectFrom('group_members').select('user_id').where('group_id', '=', red.id).execute()
  expect(await inside()).toEqual([{ user_id: student.id }])
  expect(await t.db.selectFrom('audit_events').select('data').where('name', '=', 'group.member_added').execute()).toHaveLength(1)

  await as(teacher).end({ courseId, id: (await enrolmentOf(student)).id })
  expect(await inside()).toEqual([])
})

const everyone = ['mine', 'other', 'loner']
test.each([
  ['no groups', { group_mode: 'none' }, {}, { teacher: everyone, assistant: everyone, student: everyone }],
  ['separate', { group_mode: 'separate' }, {}, { teacher: everyone, assistant: [], student: ['mine'] }],
  ['visible', { group_mode: 'visible' }, {}, { teacher: everyone, assistant: everyone, student: everyone }],
  ['forced by the course', { group_mode: 'none' }, { group_mode: 'separate', group_mode_forced: true }, { teacher: everyone, assistant: [], student: ['mine'] }],
])('the mode decides whose work is reached: %s', async (_, mode, forced, expected) => {
  const { t, course, courseId, teacher, student } = await makeClass(forced)
  const assistant = await t.make.assistant(course)
  const people: Record<string, User> = { mine: student, other: await t.make.student(course), loner: await t.make.student(course) }
  await t.make.groupOf(course, [student], { name: 'Red' })
  await t.make.groupOf(course, [people.other as User], { name: 'Blue' })
  const activity = await t.make.assignment({ course_id: courseId, ...mode })
  for (const one of Object.values(people)) await t.make.submission({ activity_id: activity.id, user_id: one.id, status: 'submitted' })

  for (const [viewer, reached] of Object.entries(expected)) {
    const ctx = await t.ctxOf({ teacher, assistant, student }[viewer] as User)
    const listed = await t.db
      .selectFrom('submissions')
      .select('user_id')
      .where('activity_id', '=', activity.id)
      .where(await groups.limit(ctx, activity, 'submissions.user_id'))
      .execute()
    const names = (test: (one: User) => boolean) => Object.keys(people).filter((name) => test(people[name] as User))
    expect(names((one) => listed.some((row) => row.user_id === one.id))).toEqual(reached)
    const one = new Map<number, boolean>()
    for (const { id } of Object.values(people)) one.set(id, await groups.reaches(ctx, activity, id))
    expect(names(({ id }) => one.get(id) === true)).toEqual(reached)
  }
})

test('a grouping narrows the groups of an activity, and stays while one uses it', async () => {
  const { t, course, courseId, teacher, student } = await makeClass()
  const red = await t.make.groupOf(course, [student], { name: 'Red' })
  await t.make.group({ course_id: courseId, name: 'Blue' })
  const grouping = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  await t.make.groupingGroup({ grouping_id: grouping.id, group_id: red.id })
  const activity = await t.make.assignment({ course_id: courseId, group_mode: 'visible', grouping_id: grouping.id })
  expect((await groups.groupsIn(t.ctx, activity)).map((group) => group.name)).toEqual(['Red'])

  const remove = () => t.as(teacher).groups.removeGrouping({ courseId, groupingId: grouping.id })
  await expect(remove()).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(await t.db.selectFrom('grouping_groups').selectAll().execute()).toHaveLength(1)
  await t.db.updateTable('activities').set({ grouping_id: null }).where('id', '=', activity.id).execute()
  await remove()
  expect(await t.db.selectFrom('groups').select('id').where('course_id', '=', courseId).execute()).toHaveLength(2)
})

test('the names of automatic groups', () => {
  expect([groupName('Group @', 0), groupName('Group @', 25), groupName('Group @', 26), groupName('Team #', 27)]).toEqual(['Group A', 'Group Z', 'Group AA', 'Team 28'])
})

test.each<[string, AutoCreateOptions['by'], number, boolean, number, number[]]>([
  ['number of groups', 'groups', 4, false, 10, [3, 3, 2, 2]],
  ['more groups than people', 'groups', 12, false, 10, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]],
  ['members per group', 'members', 4, false, 10, [4, 4, 2]],
  ['a small last group is spread', 'members', 4, true, 10, [5, 5]],
  ['a last group of 75 percent stays', 'members', 4, true, 11, [4, 4, 3]],
  ['exact', 'members', 5, true, 10, [5, 5]],
])('people are split evenly: %s', async (_, by, count, prevent_small, number, sizes) => {
  const { t, course, courseId } = await makeClass()
  for (let i = 1; i < number; i++) await t.make.student(course)
  const options: AutoCreateOptions = { scheme: 'Group @', by, count, role: 'student', order: 'random', prevent_small, skip_grouped: false }
  const plan = await planGroups(t.ctx, courseId, options, 7)
  expect(plan.map((group) => group.people.length)).toEqual(sizes)
  // The preview is what gets made.
  expect(await planGroups(t.ctx, courseId, options, 7)).toEqual(plan)
  expect(new Set(plan.flatMap((group) => group.people.map((person) => person.id))).size).toBe(number)
})

test('people are taken by role, by name, and without those who have a group', async () => {
  const { t, course, courseId, student } = await makeClass()
  await t.make.student(course, { name: 'anna Zimmer' })
  await t.make.student(course, { name: 'Bert Adams' })
  const names = async (given: Partial<AutoCreateOptions>) => {
    const options: AutoCreateOptions = { scheme: '@', by: 'groups', count: 1, role: 'student', order: 'first_name', prevent_small: false, skip_grouped: false, ...given }
    return (await planGroups(t.ctx, courseId, options, 1))[0]?.people.map((person) => person.name)
  }
  expect(await names({})).toEqual(['anna Zimmer', 'Bert Adams', 'Zoe Yang'])
  expect(await names({ order: 'last_name' })).toEqual(['Bert Adams', 'Zoe Yang', 'anna Zimmer'])
  expect(await names({ role: '' })).toHaveLength(4)
  await t.make.groupOf(course, [student], { name: 'Red' })
  expect(await names({ skip_grouped: true })).toEqual(['anna Zimmer', 'Bert Adams'])
})
