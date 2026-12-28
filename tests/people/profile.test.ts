import { beforeEach, expect, test } from 'vitest'
import { people } from '../../server/modules/people/module.ts'
import { type Class, day, makeClass, queries, refused, type User } from './class.ts'

let c: Class
let mate: User
beforeEach(async () => {
  c = await makeClass()
  mate = await c.named('Mate Inside')
})
const shown = async (by: User, of: { id: number } = c.student, courseId: number | null = null) => {
  const profile = await c.as(by).profile({ id: of.id, courseId })
  if (profile.gone) throw new Error('This account is gone.')
  return profile
}
const change = (values: object, of: { id: number } = c.student) => c.t.db.updateTable('users').set(values).where('id', '=', of.id).execute()

test('who may open a profile, the posts and the reports', async () => {
  const { t } = c
  const { expectRights, student } = await t.everybody(c.course)
  // The course of everybody() has separate groups: the assistant shares one with this student, the other student does not.
  const known = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 404, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const everyone = { ...known, stranger: 'ok', otherStudent: 'ok' } as const
  await expectRights((api) => api.people.profile({ id: student.id, courseId: null }), known)
  await expectRights((api) => api.people.profile({ id: student.id, courseId: c.courseId }), known)
  await expectRights((api) => api.people.posts({ id: student.id, courseId: null }), known)
  await expectRights((api) => api.people.reports(), everyone)
  await expectRights((api, person) => api.people.profile({ id: person?.id ?? 0, courseId: null }), everyone)
})

test('the address is shown as the person chose, but always to staff', async () => {
  const { t, student, teacher } = c
  const manager = await t.make.manager()
  const seen = async () => Promise.all([mate, teacher, manager, student].map(async (viewer) => (await shown(viewer)).email !== null))
  await change({ email_visibility: 'hidden' })
  expect(await seen()).toEqual([false, true, true, true])
  await change({ email_visibility: 'course' })
  expect(await seen()).toEqual([true, true, true, true])
  await change({ email_visibility: 'everyone' })
  expect(await seen()).toEqual([true, true, true, true])
})

test('phone, time zone and visits are for the person and for staff', async () => {
  const { t, student, teacher } = c
  await change({ phone: '555 0100', timezone: 'Europe/Amsterdam', country: 'NL', city: 'Utrecht', interests: JSON.stringify(['Kelp']), first_login_at: new Date() })
  expect(await shown(mate)).toMatchObject({ phone: null, timezone: null, visits: null, country: 'Netherlands', city: 'Utrecht', interests: ['Kelp'], editUrl: null, self: false })
  expect(await shown(teacher)).toMatchObject({ phone: null, timezone: null, visits: { first: expect.any(Date) }, editUrl: null })
  expect(await shown(student)).toMatchObject({ phone: '555 0100', timezone: 'Europe/Amsterdam', self: true, editUrl: '/settings/profile' })
  expect(await shown(await t.make.manager())).toMatchObject({ phone: '555 0100', editUrl: null })
  expect(await shown(await t.make.administrator())).toMatchObject({ editUrl: `/admin/users/${student.id}` })
})

test('extra fields show to those who may read them', async () => {
  const { t, student } = c
  for (const visibility of ['everyone', 'user']) {
    const field = await t.make.profileField({ name: `Asked ${visibility}`, type: 'text', visibility })
    await t.make.profileValue({ profile_field_id: field.id, user_id: student.id, value: 'North' })
  }
  expect((await shown(mate)).fields.map((field) => field.label)).toEqual(['Asked everyone'])
  expect((await shown(student)).fields).toHaveLength(2)
})

test('somebody is known from the courses that both are in, and no other is named', async () => {
  const { t, courseId, student, outsider } = c
  const secret = await t.make.course({ title: 'Secret course' })
  await t.make.enrolment({ course_id: secret.id, user_id: student.id })
  await refused(shown(outsider), 404)
  await refused(shown(mate, student, secret.id), 404)
  expect((await shown(mate)).courses.map((course) => course.title)).toEqual(['Marine Biology'])
  expect((await shown(student)).courses.map((course) => course.title)).toEqual(['Marine Biology', 'Secret course'])
  expect((await shown(mate, student, courseId)).course).toEqual({ id: courseId, title: 'Marine Biology', role: 'Student' })
  expect((await shown(await t.make.manager(), student, secret.id)).course?.role).toBe('Student')
})

test('students do not open the profiles that the course hides from them', async () => {
  const { student, teacher, t, courseId } = c
  await c.setting('students_see_participants', false)
  await refused(shown(student, mate), 404)
  expect((await shown(student, teacher)).name).toBe('Theo Teacher')
  await c.setting('students_see_participants', true)
  await t.make.groupOf(c.course, [student])
  await t.db.updateTable('courses').set({ group_mode: 'separate' }).where('id', '=', courseId).execute()
  await refused(shown(student, mate), 404)
  expect((await shown(teacher, mate)).name).toBe('Mate Inside')
})

test('staff reach the grades and the logs of a student from the course profile', async () => {
  const { t, courseId, student, teacher } = c
  const labels = async (by: User, course: number | null = courseId) => (await shown(by, student, course)).reports.map((report) => report.label)
  expect((await shown(teacher, student, courseId)).reports).toEqual([
    { label: 'Grades', url: `/courses/${courseId}/grades/user?student=${student.id}` },
    { label: 'Logs', url: `/courses/${courseId}/reports/logs?person=${student.id}` },
  ])
  expect(await labels(teacher, null)).toEqual([])
  expect(await labels(mate)).toEqual([])
  expect(await labels(student)).toEqual(['Browser sessions', 'Grades overview'])
  expect((await shown(teacher, teacher, courseId)).reports.map((report) => report.label)).toEqual(['Browser sessions', 'Grades overview'])

  // An assistant in a course with separate groups finds nobody from another group.
  const assistant = await t.make.assistant(c.course)
  expect(await labels(assistant)).toEqual(['Grades'])
  await t.db.updateTable('courses').set({ group_mode: 'separate' }).where('id', '=', courseId).execute()
  await refused(labels(assistant), 404)
})

test('others see only the badges that somebody shows', async () => {
  const { t, courseId, student } = c
  const badge = await t.make.badge({ name: 'Diver', course_id: courseId, status: 'active' })
  const site = await t.make.badge({ name: 'Helper', course_id: null, status: 'active' })
  await t.make.badgeAward({ badge_id: badge.id, user_id: student.id, is_public: true })
  await t.make.badgeAward({ badge_id: site.id, user_id: student.id, is_public: false })
  const names = async (by: User, course: number | null = null) => (await shown(by, student, course)).badges.map((one) => one.name).toSorted()
  expect(await names(mate)).toEqual(['Diver'])
  expect(await names(student)).toEqual(['Diver', 'Helper'])
  expect(await names(student, courseId)).toEqual(['Diver'])
})

test('somebody suspended or erased is gone, except for site staff', async () => {
  const { t, student } = c
  const manager = await t.make.manager()
  const read = (by: User) => c.as(by).profile({ id: student.id, courseId: null })
  await change({ suspended_at: new Date() })
  expect(await read(mate)).toEqual({ gone: true, name: 'Zoe Yang' })
  await refused(c.as(mate).posts({ id: student.id, courseId: null }), 404)
  expect((await read(manager)).gone).toBe(false)
  await change({ erased_at: new Date() })
  expect(await read(manager)).toEqual({ gone: true, name: 'Deleted user' })
  await refused(c.as(manager).posts({ id: student.id, courseId: null }), 404)
})

test('posts are only those that the reader could read in the forum itself', async () => {
  const { t, courseId, student, teacher, outsider } = c
  const open = await t.make.forum({ course_id: courseId, title: 'Sea talk' })
  const hidden = await t.make.forum({ course_id: courseId, is_visible: false })
  const questions = await t.make.forum({ course_id: courseId }, { type: 'qanda' })
  const secret = await t.make.course()
  await t.make.enrolment({ course_id: secret.id, user_id: student.id })
  const elsewhere = await t.make.forum({ course_id: secret.id })
  const old = new Date(Date.now() - day)

  const start = async (forum: { id: number }, by: User, title: string, body: string) => {
    const discussion = await t.make.discussion({ activity_id: forum.id, user_id: by.id, title })
    const post = await t.make.post({ discussion_id: discussion.id, user_id: by.id, body, created_at: old })
    return { discussion_id: discussion.id, parent_id: post.id }
  }
  const mine = await start(open, student, 'Kelp talk', 'Kelp **forests** grow fast')
  const tides = await start(open, mate, 'Tides', 'High')
  await t.make.post({ ...tides, user_id: student.id, body: 'Low tide answer', created_at: old })
  await t.make.post({ ...mine, user_id: student.id, body: 'Between us two', private_to_user_id: teacher.id, created_at: old })
  await t.make.post({ ...mine, user_id: student.id, body: 'Taken back', deleted_at: new Date(), created_at: old })
  await start(hidden, student, 'Hidden talk', 'Behind a curtain')
  await t.make.post({ ...(await start(questions, teacher, 'Why is the sea salty?', 'Explain')), user_id: student.id, body: 'Because of rivers', created_at: old })
  await start(elsewhere, student, 'Elsewhere', 'In another course')
  const list = async (by: User, given: object = {}) => (await c.as(by).posts({ id: student.id, courseId: null, ...given })).posts.map((post) => post.body).toSorted()

  expect(await list(mate)).toEqual(['Kelp **forests** grow fast', 'Low tide answer'])
  expect(await list(teacher)).toEqual(['Because of rivers', 'Behind a curtain', 'Between us two', 'Kelp **forests** grow fast', 'Low tide answer'])
  expect(await list(student)).toEqual(['Because of rivers', 'Between us two', 'In another course', 'Kelp **forests** grow fast', 'Low tide answer'])
  expect(await list(mate, { starts: true })).toEqual(['Kelp **forests** grow fast'])
  expect((await c.as(mate).posts({ id: student.id, courseId })).posts).toContainEqual(
    expect.objectContaining({ heading: 'Re: Tides', course: 'Marine Biology', activity: 'Sea talk', discussion_id: tides.discussion_id }),
  )
  await refused(list(mate, { courseId: secret.id }), 404)
  await refused(list(outsider), 404)
})

test('posts come in pages, and more of them ask no more questions', async () => {
  const { t, courseId, student } = c
  const forum = await t.make.forum({ course_id: courseId })
  const discussion = await t.make.discussion({ activity_id: forum.id, user_id: student.id })
  const write = async (count: number) => {
    for (let i = 0; i < count; i++) await t.make.post({ discussion_id: discussion.id, user_id: student.id })
  }
  const read = (page = 1) => c.as(mate).posts({ id: student.id, courseId: null, page })
  await write(2)
  await read()
  const few = await queries(read)
  await write(20)
  expect(await queries(read)).toBe(few)
  expect((await read(2)).posts).toHaveLength(2)
  expect((await read(2)).total).toBe(22)
})

test('the reports page lists what each person may open', async () => {
  const { t, courseId, student, teacher } = c
  expect(await c.as(student).reports()).toEqual({ courses: [], site: [] })
  expect(await c.as(teacher).reports()).toEqual({ courses: [{ id: courseId, title: 'Marine Biology' }], site: [] })
  expect((await c.as(await t.make.administrator()).reports()).site).toContainEqual({ label: expect.any(String), url: '/admin/audit' })
})

test('the own data name every course', async () => {
  const { t, student } = c
  await c.set(student, { ended_at: new Date() })
  expect(await people.ownData(t.ctx, student.id)).toEqual({ courses: [expect.objectContaining({ course: 'Marine Biology', role: 'student', ended_at: expect.any(Date) })] })
})
