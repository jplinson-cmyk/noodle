import { beforeEach, expect, test } from 'vitest'
import * as groups from '../../server/core/groups.ts'
import { decrypt } from '../../server/core/secret.ts'
import type { GroupMode } from '../../shared/course.ts'
import { makeScene, type Scene, setModules } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const group = async (name: string, people: { id: number }[] = []) => {
  const made = await groups.createGroup(s.as(s.teacher), s.course.id, { name })
  await groups.addMembers(
    s.as(s.teacher),
    made,
    people.map((person) => person.id),
  )
  return made
}
const members = async (groupId: number) => {
  const rows = await s.db.selectFrom('group_members').select('user_id').where('group_id', '=', groupId).orderBy('user_id').execute()
  return rows.map((row) => row.user_id)
}

test('only people in the course join, and they leave with their enrolment', async () => {
  const other = await s.make.user()
  const red = await group('Red', [s.student, other])
  expect(await members(red.id)).toEqual([s.student.id])
  expect(await groups.addMembers(s.as(s.teacher), red, [s.student.id])).toBe(0)
  await groups.leaveAll(s.as(s.teacher), s.course.id, [s.student.id])
  expect(await members(red.id)).toEqual([])
})

const everyone = ['mine', 'other', 'loner']
test.each<[string, GroupMode, GroupMode, boolean, Record<'teacher' | 'assistant' | 'student', string[]>]>([
  ['no groups', 'none', 'none', false, { teacher: everyone, assistant: everyone, student: everyone }],
  ['separate', 'separate', 'none', false, { teacher: everyone, assistant: [], student: ['mine'] }],
  ['visible', 'visible', 'none', false, { teacher: everyone, assistant: everyone, student: everyone }],
  ['forced by the course', 'none', 'separate', true, { teacher: everyone, assistant: [], student: ['mine'] }],
])('the mode decides whose work is reached: %s', async (_, group_mode, courseMode, group_mode_forced, expected) => {
  await s.change('courses', s.course.id, { group_mode: courseMode, group_mode_forced })
  const activity = await s.activity({ type: 'assignment', group_mode })
  const people: Record<string, Scene['student']> = { mine: s.student, other: await s.make.student(s.course), loner: await s.make.student(s.course) }
  await group('Red', [s.student])
  await group('Blue', [people.other as Scene['student']])
  for (const user of Object.values(people)) await s.make.submission({ activity_id: activity.id, user_id: user.id })

  const viewers = { teacher: s.teacher, assistant: await s.make.assistant(s.course), student: s.student }
  for (const [role, viewer] of Object.entries(viewers)) {
    const reached = expected[role as keyof typeof expected]
    const ctx = s.as(viewer)
    const listed = await s.db
      .selectFrom('submissions')
      .select('user_id')
      .where(await groups.limit(ctx, activity, 'submissions.user_id'))
      .execute()
    for (const [name, user] of Object.entries(people)) {
      expect(
        listed.some((row) => row.user_id === user.id),
        `${role} list: ${name}`,
      ).toBe(reached.includes(name))
      expect(await groups.reaches(ctx, activity, user.id), `${role} one: ${name}`).toBe(reached.includes(name))
    }
  }
})

test('a group the reader cannot choose is not found', async () => {
  const activity = await s.activity({ group_mode: 'separate' })
  const [red, blue] = [await group('Red', [s.student]), await group('Blue')]
  const ctx = s.as(s.student)
  expect((await groups.choices(ctx, activity)).map((one) => one.name)).toEqual(['Red'])
  await expect(groups.limit(ctx, activity, 'users.id', blue.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await groups.limit(ctx, activity, 'users.id', red.id)
  expect((await groups.choices(s.as(s.teacher), activity)).map((one) => one.name)).toEqual(['Blue', 'Red'])
})

test('a grouping narrows the groups of an activity and stays while it is used', async () => {
  const [red, , green] = [await group('Red', [s.student]), await group('Blue'), await group('Green', [s.student])]
  const grouping = await s.make.grouping({ course_id: s.course.id })
  await s.make.groupingGroup({ grouping_id: grouping.id, group_id: red.id })
  const activity = await s.activity({ group_mode: 'visible', grouping_id: grouping.id })

  expect((await groups.groupsIn(s.as(s.teacher), activity)).map((one) => one.id)).toEqual([red.id])
  expect((await groups.mine(s.as(s.student), activity, s.student.id)).map((one) => one.id)).toEqual([red.id])
  expect((await groups.groupsOf(s.as(s.student), s.student.id, s.course.id)).map((one) => one.id)).toEqual([green.id, red.id])
  expect(await groups.deleteGrouping(s.as(s.teacher), grouping.id)).toBe(false)
  await s.change('activities', activity.id, { grouping_id: null })
  expect(await groups.deleteGrouping(s.as(s.teacher), grouping.id)).toBe(true)
  expect(await s.db.selectFrom('groups').select('id').execute()).toHaveLength(3)
})

test('a group with an override goes only when the module lets go of it', async () => {
  const red = await group('Red', [s.student])
  const quiz = await s.activity({ type: 'quiz' })
  await s.make.quizOverride({ activity_id: quiz.id, group_id: red.id, user_id: null })
  expect(await groups.deleteGroup(s.as(s.teacher), red)).toBe(false)
  expect(await members(red.id)).toEqual([s.student.id])

  setModules({
    name: 'quizzes',
    on: {
      async 'group.deleting'(ctx, { groupId }) {
        await ctx.db.deleteFrom('quiz_overrides').where('group_id', '=', groupId).execute()
      },
    },
  })
  try {
    expect(await groups.deleteGroup(s.as(s.teacher), red)).toBe(true)
  } finally {
    setModules()
  }
  expect(await s.audited('group.deleted')).toEqual([{ name: 'Red' }])
})

test('the enrolment key of a group is stored encrypted', async () => {
  const red = await groups.createGroup(s.as(s.teacher), s.course.id, { name: 'Red', enrolment_key: 'SECRET1' })
  expect(red.enrolment_key).not.toContain('SECRET1')
  expect(decrypt(red.enrolment_key as string)).toBe('SECRET1')
  expect((await groups.changeGroup(s.as(s.teacher), red.id, { enrolment_key: null })).enrolment_key).toBeNull()
})

test('separate groups in a course limit an assistant to their own', async () => {
  await s.change('courses', s.course.id, { group_mode: 'separate' })
  const course = await s.db.selectFrom('courses').selectAll().where('id', '=', s.course.id).executeTakeFirstOrThrow()
  const [assistant, stranger] = [await s.make.assistant(s.course), await s.make.student(s.course)]
  await group('Red', [assistant, s.student])
  const blue = await group('Blue', [stranger])

  const seen = async (viewer: Scene['student'], groupId?: number) => {
    const rows = await s.db
      .selectFrom('enrolments')
      .select('user_id')
      .where(await groups.limitCourse(s.as(viewer), course, 'enrolments.user_id', groupId))
      .execute()
    return rows.map((row) => row.user_id).sort((a, b) => a - b)
  }
  expect(await seen(assistant)).toEqual([s.student.id, assistant.id])
  expect(await seen(assistant, blue.id)).toEqual([])
  expect(await seen(s.teacher)).toEqual([s.teacher.id, s.student.id, assistant.id, stranger.id])
  expect(await seen(s.teacher, blue.id)).toEqual([stranger.id])
  expect((await groups.courseChoices(s.as(assistant), course)).map((one) => one.name)).toEqual(['Red'])

  const known = async (viewer: Scene['student']) =>
    (
      await s.db
        .selectFrom('enrolments')
        .select('user_id')
        .where(await groups.known(s.as(viewer), [course]))
        .execute()
    )
      .map((row) => row.user_id)
      .sort((a, b) => a - b)
  expect(await known(assistant)).toEqual([s.teacher.id, s.student.id, assistant.id])
  expect(await known(s.teacher)).toEqual([s.teacher.id, s.student.id, assistant.id, stranger.id])
})

test('who may read about the membership of a group follows its visibility', async () => {
  const [mate, outsider] = [await s.make.student(s.course), await s.make.student(s.course)]
  for (const visibility of ['all', 'members', 'own', 'none']) await s.make.groupOf(s.course, [s.student, mate], { name: visibility, visibility })
  const all = await groups.groupsOf(s.as(s.teacher), s.student.id, s.course.id)
  const shown = async (viewer: Scene['student']) => new Set((await groups.shownGroups(s.as(viewer), s.course, all, s.student.id)).map((one) => one.name))
  expect(await shown(s.teacher)).toEqual(new Set(['all', 'members', 'own', 'none']))
  expect(await shown(s.student)).toEqual(new Set(['all', 'members', 'own']))
  expect(await shown(mate)).toEqual(new Set(['all', 'members']))
  expect(await shown(outsider)).toEqual(new Set(['all']))
})

// ---- Many groups at once

const options = { scheme: 'Group @', by: 'groups', count: 2, role: 'student', order: 'random', prevent_small: false, skip_grouped: false } as const

test('names of automatic groups', () => {
  expect([groups.groupName('Group @', 0), groups.groupName('Group @', 25), groups.groupName('Group @', 26), groups.groupName('Team #', 27)]).toEqual([
    'Group A',
    'Group Z',
    'Group AA',
    'Team 28',
  ])
})

test.each<[string, 'groups' | 'members', number, boolean, number[], number]>([
  ['number of groups', 'groups', 4, false, [3, 3, 2, 2], 10],
  ['more groups than people', 'groups', 12, false, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0], 10],
  ['members per group', 'members', 4, false, [4, 4, 2], 10],
  ['a small last group is spread', 'members', 4, true, [5, 5], 10],
  ['a last group of 75 percent stays', 'members', 4, true, [4, 4, 3], 11],
  ['exact', 'members', 5, true, [5, 5], 10],
])('people are split evenly: %s', async (_, by, count, prevent_small, sizes, people) => {
  for (let n = 1; n < people; n++) await s.make.student(s.course)
  const plan = () => groups.planGroups(s.as(s.teacher), s.course.id, { ...options, by, count, prevent_small }, 7)
  const planned = await plan()
  expect(planned.map((one) => one.people.length)).toEqual(sizes)
  expect(await plan()).toEqual(planned)
  expect(new Set(planned.flatMap((one) => one.people.map((person) => person.id))).size).toBe(people)
})

test('planned groups are made in a grouping, and people in a group can be skipped', async () => {
  await s.make.student(s.course)
  const grouping = await s.make.grouping({ course_id: s.course.id })
  const ctx = s.as(s.teacher)
  await groups.createPlanned(ctx, s.course.id, await groups.planGroups(ctx, s.course.id, { ...options, scheme: 'Team #' }, 1), grouping.id)
  const made = await groups.groupsIn(ctx, { course_id: s.course.id, grouping_id: grouping.id })
  expect(made.map((one) => one.name)).toEqual(['Team 1', 'Team 2'])
  for (const one of made) expect(await members(one.id)).toHaveLength(1)
  expect((await groups.planGroups(ctx, s.course.id, { ...options, skip_grouped: true }, 1)).flatMap((one) => one.people)).toEqual([])
})
