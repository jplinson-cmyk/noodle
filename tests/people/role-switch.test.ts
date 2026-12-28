import { beforeEach, expect, test } from 'vitest'
import { canMark, canTeach, activity as onActivity, course as rights } from '../../server/rights/index.ts'
import type { RoleToTry } from '../../shared/people.ts'
import { type Class, makeClass, refused, type User } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})
const tryOut = (by: User, role: RoleToTry | null, courseId = c.courseId) => c.as(by).switchRole({ courseId, role })
const strip = (by: User) => c.as(by).standing({ courseId: c.courseId })
const mayDo = async (by: User) => {
  const ctx = await c.t.ctxOf(by)
  return { mark: await canMark(ctx, c.course), teach: await canTeach(ctx, c.course) }
}
const everything = { mark: true, teach: true }
const nothing = { mark: false, teach: false }

test('who may try out a role, and who sees the strip', async () => {
  const { expectRights } = await c.t.everybody(c.course)
  const editors = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await expectRights((api) => api.people.switchRole({ courseId: c.courseId, role: 'student' }), editors)
  // Also while the smaller role is on: this is the way back.
  await expectRights((api) => api.people.switchRole({ courseId: c.courseId, role: null }), editors)
  await expectRights((api) => api.people.standing({ courseId: c.courseId }), { ...editors, student: 'ok', otherStudent: 'ok', assistant: 'ok' })
})

test('a teacher and a manager act as a student until they return', async () => {
  const { t, courseId, teacher } = c
  for (const person of [teacher, await t.make.manager(), await t.make.administrator()]) {
    expect(await strip(person)).toEqual({ trying: null, guest: false, canJoin: false })
    await tryOut(person, 'student')
    expect(await mayDo(person)).toEqual(nothing)
    expect(await strip(person)).toEqual({ trying: 'student', guest: false, canJoin: false })
    await refused(c.as(person).methods({ courseId }), 403)
    expect(await rights.switchRole(await t.ctxOf(person), c.course)).toBe('yes')

    await tryOut(person, null)
    expect(await mayDo(person)).toEqual(everything)
  }
  expect((await c.audited('role.switched')).map((line) => line.data)).toEqual(Array(3).fill({ role: 'student' }))
})

test('an assistant marks but does not edit, and a guest only reads', async () => {
  const { courseId, teacher } = c
  await tryOut(teacher, 'assistant')
  expect(await mayDo(teacher)).toEqual({ mark: true, teach: false })
  await refused(c.as(teacher).methods({ courseId }), 403)
  await tryOut(teacher, 'guest')
  expect(await mayDo(teacher)).toEqual(nothing)
  expect(await strip(teacher)).toMatchObject({ trying: 'guest', guest: false })
  await refused(c.list(teacher), 403)
})

test('the role stays inside one course', async () => {
  const { t, teacher } = c
  const second = await t.make.course()
  await t.make.enrolment({ course_id: second.id, user_id: teacher.id, role: 'teacher' })
  await tryOut(teacher, 'student')
  expect(await canTeach(await t.ctxOf(teacher), second)).toBe(true)
  await tryOut(teacher, 'guest', second.id)
  await tryOut(teacher, null)
  expect(await mayDo(teacher)).toEqual(everything)
  expect(await canTeach(await t.ctxOf(teacher), second)).toBe(false)
})

test('switching never gives more rights', async () => {
  const { t, teacher, student } = c
  await expect(tryOut(teacher, 'teacher' as 'guest')).rejects.toThrow()
  await tryOut(teacher, 'assistant')
  await c.set(teacher, { role: 'student' })
  expect(await mayDo(teacher)).toEqual(nothing)
  expect(await strip(teacher)).toMatchObject({ trying: null })
  await refused(tryOut(student, 'assistant'), 403)
  await refused(tryOut(await t.make.assistant(c.course), 'student'), 403)
})

/** The page of the course as this person gets it, in one string. */
const coursePage = async (by: User) => JSON.stringify(await c.t.as(by).content.course({ courseId: c.courseId }))
const may = async (by: User, activity: { id: number }) => {
  const ctx = await c.t.ctxOf(by)
  const row = await c.t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
  return Promise.all([onActivity.participate(ctx, row), onActivity.complete(ctx, row), onActivity.update(ctx, row)])
}

test('somebody who tries out a role sees no hidden activities, and nothing is saved', async () => {
  const { t, courseId, teacher } = c
  const open = await t.make.assignment({ course_id: courseId, title: 'Read me first', completion_rule: 'viewed' })
  const manual = await t.make.page({ course_id: courseId, completion_rule: 'manual' })
  const hidden = await t.make.page({ course_id: courseId, title: 'Answers for staff', is_visible: false })
  for (const person of [teacher, await t.make.manager()]) {
    for (const role of ['student', 'guest'] as const) {
      await tryOut(person, role)
      expect(await coursePage(person)).toContain('Read me first')
      expect(await coursePage(person)).not.toContain('Answers for staff')
      await refused(t.as(person).content.activity({ activityId: hidden.id }), 404)
      expect([...(await may(person, open)), ...(await may(person, manual))]).not.toContain('yes')
      await t.as(person).content.view({ activityId: open.id })
    }
    await tryOut(person, 'assistant')
    expect(await coursePage(person)).toContain('Answers for staff')
    await tryOut(person, null)
  }
  expect(await t.db.selectFrom('activity_completions').selectAll().execute()).toEqual([])
  await t.as(c.student).content.view({ activityId: open.id })
  expect(await t.db.selectFrom('activity_completions').selectAll().execute()).toHaveLength(1)
})

test('a guest reads what students see and takes part in nothing', async () => {
  const { t, courseId, teacher, outsider } = c
  await c.setting('allow_guest_access', true)
  await c.as(teacher).switchMethod({ courseId, key: 'guest', on: true })
  const hidden = await t.make.page({ course_id: courseId, title: 'Answers for staff', is_visible: false })
  const locked = await t.make.page({ course_id: courseId, opens_at: new Date(Date.now() + 86_400_000) })
  const { make } = t
  const all = [
    await make.page({ course_id: courseId }),
    await make.assignment({ course_id: courseId }),
    await make.forum({ course_id: courseId }),
    await make.quiz({ course_id: courseId }),
  ]
  for (const activity of all) {
    expect((await t.as(outsider).core.activity({ activityId: activity.id })).id).toBe(activity.id)
    expect(await may(outsider, activity)).not.toContain('yes')
    await t.as(outsider).content.view({ activityId: activity.id })
  }
  expect(await coursePage(outsider)).not.toContain('Answers for staff')
  await refused(t.as(outsider).core.activity({ activityId: hidden.id }), 404)
  await refused(t.as(outsider).core.activity({ activityId: locked.id }), 403)
  expect(await t.db.selectFrom('activity_completions').selectAll().execute()).toEqual([])
  await c.setting('allow_guest_access', false)
  await refused(t.as(outsider).core.activity({ activityId: all[0]?.id ?? 0 }), 404)
})

test('somebody who reads as a guest is told, and shown the way in when it is open', async () => {
  const { t, courseId, teacher, student, outsider } = c
  await c.setting('allow_guest_access', true)
  await c.as(teacher).switchMethod({ courseId, key: 'guest', on: true })
  expect(await strip(outsider)).toEqual({ trying: null, guest: true, canJoin: false })
  await c.saveSelf()
  expect(await strip(outsider)).toEqual({ trying: null, guest: true, canJoin: true })
  expect(await strip(student)).toEqual({ trying: null, guest: false, canJoin: false })
  await c.setting('allow_guest_access', false)
  await refused(strip(await t.make.user()), 403)
})

test('the menu of the course leads to the list, for students only if the site allows it', async () => {
  const { t, courseId, student, teacher } = c
  const menu = async (by: User) => (await t.as(by).core.course({ courseId })).menu.map((item) => item.url)
  const list = `/courses/${courseId}/participants`
  expect(await menu(student)).toContain(list)
  expect(await menu(student)).not.toContain(`/courses/${courseId}/switch-role`)
  await c.setting('students_see_participants', false)
  expect(await menu(student)).not.toContain(list)
  expect(await menu(teacher)).toEqual(expect.arrayContaining([list, `/courses/${courseId}/enrolment-methods`, `/courses/${courseId}/switch-role`]))
})
