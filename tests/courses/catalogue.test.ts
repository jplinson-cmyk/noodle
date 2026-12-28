import { beforeEach, expect, test } from 'vitest'
import { isYes, course as rights, startSwitch } from '../../server/rights/index.ts'
import type { Row } from '../kit/index.ts'
import { inDays, makeScene, queriesOf, type Scene, withKey } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
type Filter = Parameters<ReturnType<Scene['t']['as']>['courses']['list']>[0]
const list = (person: Row<'users'>, filter: Partial<Filter> = {}) => s.t.as(person).courses.list({ search: '', category: null, status: '', page: 1, ...filter })
const titles = async (person: Row<'users'>, filter: Partial<Filter> = {}) => (await list(person, filter)).courses.map((course) => course.title)

test('the list agrees with the policy for every kind of person and course', async () => {
  const { t } = s
  const people = { ...(await t.everybody(s.course)), member: s.outsider }
  await s.setting({ allow_guest_access: true })
  const states = [
    {},
    { is_published: false },
    { starts_at: inDays(2) },
    { ends_at: inDays(-2) },
    { deleted_at: new Date() },
    withKey('OPENSEA1'),
    { ...withKey('OPENSEA1'), is_published: false },
    { ...withKey('OPENSEA1'), starts_at: inDays(2) },
  ]
  for (const guests of [null, true, false]) {
    for (const state of states) {
      const course = await t.make.course(state)
      if (guests !== null) await t.make.enrolmentMethod({ course_id: course.id, type: 'guest', enabled: guests })
      for (const [role, given] of [
        ['student', {}],
        ['student', { status: 'suspended' }],
        ['student', { starts_at: inDays(1) }],
        ['student', { ended_at: inDays(-1) }],
        ['assistant', {}],
        ['teacher', {}],
      ] as const) {
        const user = await t.make.user()
        await t.make.enrolment({ course_id: course.id, user_id: user.id, role, ...given })
        await agree(user, `${role} ${JSON.stringify(given)}`)
      }
    }
  }
  for (const person of [people.stranger, people.student, people.assistant, people.teacher, people.manager, people.administrator]) await agree(person, person.name)

  async function agree(person: Row<'users'>, name: string) {
    const ctx = await t.ctxOf(person)
    const courses = await t.db.selectFrom('courses').selectAll().where('deleted_at', 'is', null).orderBy('id').execute()
    const allowed: number[] = []
    for (const course of courses) if (isYes(await rights.seeInCatalogue(ctx, course))) allowed.push(course.id)
    const shown: number[] = []
    for (let page = 1; ; page++) {
      const { courses } = await list(person, { page })
      if (courses.length === 0) break
      shown.push(...courses.map((course) => course.id))
    }
    expect([name, shown.sort((a, b) => a - b)]).toEqual([name, allowed])
  }
}, 120_000)

test('a teacher who tries out a role finds what that role finds', async () => {
  const draft = await s.t.make.course({ title: 'Hidden depths', is_published: false })
  const teacher = await s.t.make.teacher(draft)
  expect(await titles(teacher)).toEqual(['Hidden depths'])
  await startSwitch(await s.t.ctxOf(teacher), draft, 'student')
  expect(await titles(teacher)).toEqual([])
})

test('a card says what a person can do with the course', async () => {
  const { t, student, teacher, outsider, manager } = s
  expect((await list(student)).courses).toEqual([
    expect.objectContaining({ id: s.courseId, code: 'BIO-101', role: 'Student', teachers: ['Theo Teacher'], canOpen: true, isPublished: true, isDeleted: false, cover: null }),
  ])
  await s.change({ starts_at: inDays(3) })
  // Before it starts there is a date in place of the button.
  expect((await list(student)).courses).toEqual([expect.objectContaining({ canOpen: false, startsAt: expect.any(Date) })])
  expect((await list(teacher)).courses).toEqual([expect.objectContaining({ canOpen: true, role: 'Teacher' })])
  // Somebody outside can join it, and is not told more.
  await s.change(withKey('OPENSEA1'))
  expect((await list(outsider)).courses).toEqual([expect.objectContaining({ canOpen: false, role: null, startsAt: null })])

  await s.change({ is_published: false })
  expect([await titles(student), await titles(outsider), await titles(teacher), await titles(manager)]).toEqual([[], [], ['Marine Biology'], ['Marine Biology']])
  expect((await list(student)).manages).toBe(false)
  expect((await list(manager)).manages).toBe(true)
  await t.make.course()
  expect((await list(manager)).total).toBe(2)
})

test('the summary is plain text', async () => {
  await s.change({ summary: '## Tides\n\nWhat **moves** the [sea](https://example.org) & <b>why</b>?' })
  const [card] = (await list(s.student)).courses
  expect(card?.summary).toContain('Tides What moves the sea')
  expect(card?.summary).not.toMatch(/\*\*|##|https/)
})

test('search finds titles and codes in any case, and takes every character as it is', async () => {
  await s.t.make.course({ title: 'Statistics 100%', code: 'ST_1' })
  await s.t.make.course({ title: 'Statistics 100 days', code: 'STX1' })
  const { manager } = s
  expect(await titles(manager, { search: 'marine' })).toEqual(['Marine Biology'])
  expect(await titles(manager, { search: ' bio-1 ' })).toEqual(['Marine Biology'])
  expect(await titles(manager, { search: '100%' })).toEqual(['Statistics 100%'])
  expect(await titles(manager, { search: 'st_1' })).toEqual(['Statistics 100%'])
})

test('a category brings along those inside it, and only managers read hidden ones in the menu', async () => {
  const { t, manager, student } = s
  const science = await t.make.category({ name: 'Science' })
  const biology = await t.make.category({ name: 'Biology', parent_id: science.id, visible: false })
  await t.make.course({ title: 'Cells', category_id: biology.id })
  await t.make.course({ title: 'Atoms', category_id: science.id })
  expect(await titles(manager, { category: science.id })).toEqual(['Atoms', 'Cells'])
  expect(await titles(manager, { category: biology.id })).toEqual(['Cells'])
  expect(await titles(manager, { category: 999_999 })).toEqual([])
  const menu = async (person: Row<'users'>) => (await list(person)).categories.map((one) => one.label)
  expect(await menu(manager)).toContain('Science / Biology')
  expect(await menu(student)).not.toContain('Science / Biology')
})

test('managers filter by status, and for others it does nothing', async () => {
  const { t, manager, teacher } = s
  const draft = await t.make.course({ title: 'Draft', is_published: false })
  const gone = await t.make.course({ title: 'Gone', deleted_at: new Date() })
  for (const course of [draft, gone]) await t.make.enrolment({ course_id: course.id, user_id: teacher.id, role: 'teacher' })
  expect(await titles(manager)).toEqual(['Draft', 'Marine Biology'])
  expect(await titles(manager, { status: 'published' })).toEqual(['Marine Biology'])
  expect(await titles(manager, { status: 'draft' })).toEqual(['Draft'])
  expect(await titles(manager, { status: 'deleted' })).toEqual(['Gone'])
  for (const status of ['published', 'draft', 'deleted'] as const) expect(await titles(teacher, { status })).toEqual(['Draft', 'Marine Biology'])
})

test('a manager restores a deleted course', async () => {
  const { t, manager, teacher, courseId } = s
  await s.change({ deleted_at: new Date() })
  await expect(t.as(teacher).courses.restore({ courseId })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await t.as(manager).courses.restore({ courseId })
  expect((await s.read()).deleted_at).toBeNull()
  // One that is not deleted has nothing to bring back.
  await expect(t.as(manager).courses.restore({ courseId })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await s.log()).toEqual(['course.restored'])
})

test('the key of a course reaches only who may change it', async () => {
  await s.change(withKey('OPENSEA1'))
  const { t, courseId, student, outsider, teacher } = s
  for (const person of [student, outsider]) {
    expect(JSON.stringify([await list(person), await t.as(person).courses.joining({ courseId })])).not.toContain('OPENSEA1')
  }
  expect((await t.as(teacher).courses.form({ courseId })).joining?.key).toBe('OPENSEA1')
})

test('more courses take no more queries', async () => {
  const { t, manager, teacher } = s
  const more = async () => {
    const course = await t.make.course()
    await t.make.teacher(course)
    await t.make.student(course)
    await t.make.enrolment({ course_id: course.id, user_id: teacher.id, role: 'assistant' })
  }
  await more()
  for (const person of [manager, teacher]) {
    await list(person)
    const few = await queriesOf(t, () => list(person))
    for (let count = 0; count < 4; count++) await more()
    expect(await queriesOf(t, () => list(person))).toBe(few)
  }
})
