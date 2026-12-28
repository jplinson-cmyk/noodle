import { beforeEach, expect, test } from 'vitest'
import { encrypt } from '../../server/core/secret.ts'
import type { Row } from '../kit/index.ts'
import { day, inDays, makeScene, notFound, type Scene, withKey, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene(withKey('OPENSEA1'))
})
const join = (person: Row<'users'>, key: string, courseId = s.courseId) => s.t.as(person).courses.join({ courseId, key })
const joining = (person: Row<'users'>, courseId = s.courseId) => s.t.as(person).courses.joining({ courseId })
const notWorking = wrong({ key: 'That key did not work. Check it with your teacher.' })
const tooMany = wrong({ key: 'Too many tries. Wait a minute, then try again.' })

test('the right key makes somebody a student, and the course opens', async () => {
  const { t, outsider, courseId } = s
  await s.method('self', { duration_days: 10, welcome_text: 'Hello {name}, this is {course}. {other}' })
  expect(await joining(outsider)).toMatchObject({
    enter: null,
    title: 'Marine Biology',
    self: { name: 'Self enrolment (Student)', closed: null, needsKey: true, takesKey: true },
    guests: null,
  })
  // Typed as people do.
  expect(await join(outsider, ' opensea1 ')).toEqual({ enter: `/courses/${courseId}`, joined: true })
  const enrolment = await s.enrolmentOf(outsider)
  expect(enrolment).toMatchObject({ role: 'student', status: 'active', method: 'self' })
  expect(Math.round(((enrolment?.ends_at?.getTime() ?? 0) - Date.now()) / day)).toBe(10)
  expect(await joining(outsider)).toEqual({ enter: `/courses/${courseId}` })
  expect(await s.log()).toEqual(['enrolment.added'])
  await t.jobs.all()
  expect(await t.notices(outsider)).toEqual([
    expect.objectContaining({ type: 'course.added', body: 'Hello Olga Outside, this is Marine Biology. {other}', url: `/courses/${courseId}` }),
  ])
})

test('a course that has not started sends people back to the list, which has the date', async () => {
  await s.change({ starts_at: inDays(2) })
  expect(await join(s.outsider, 'OPENSEA1')).toEqual({ enter: '/courses', joined: true })
  await s.t.jobs.all()
  expect(await s.t.notices(s.outsider)).toEqual([expect.objectContaining({ url: '/courses' })])
})

test('a wrong key gets one and the same answer for every reason', async () => {
  const { t, outsider, courseId } = s
  await expect(join(outsider, 'WRONG')).rejects.toMatchObject(notWorking)
  await expect(join(outsider, ' ')).rejects.toMatchObject(wrong({ key: 'Enter the enrolment key.' }))
  await s.method('self', { max_people: 1 })
  await t.make.enrolment({ course_id: courseId, method: 'self' })
  await expect(join(outsider, 'OPENSEA1')).rejects.toMatchObject(notWorking)
  expect(await s.enrolmentOf(outsider)).toBeUndefined()
})

test('somebody unenrolled joins again as a student, and somebody suspended does not', async () => {
  const { t, courseId } = s
  const left = await t.make.user()
  await t.make.enrolment({ course_id: courseId, user_id: left.id, role: 'teacher', ended_at: inDays(-1) })
  const suspended = await t.make.user()
  await t.make.enrolment({ course_id: courseId, user_id: suspended.id, status: 'suspended' })
  expect((await join(left, 'OPENSEA1')).joined).toBe(true)
  expect(await s.enrolmentOf(left)).toMatchObject({ role: 'student', ended_at: null })
  await expect(join(suspended, 'OPENSEA1')).rejects.toMatchObject(notWorking)
  expect(await joining(suspended)).toMatchObject({ closedToMe: 'Your enrolment in this course is suspended.', self: null })
})

test('the page says why somebody who is listed cannot come in', async () => {
  const { t, courseId } = s
  await t.at('2026-01-05 09:00')
  const reads = async (given: object) => {
    const person = await t.make.user()
    await t.make.enrolment({ course_id: courseId, user_id: person.id, ...given })
    return joining(person)
  }
  expect(await reads({ starts_at: new Date('2026-02-01T10:00Z') })).toMatchObject({ closedToMe: expect.stringMatching(/^Your enrolment in this course starts on .*2026/) })
  expect(await reads({ ends_at: new Date('2026-01-01T10:00Z') })).toMatchObject({ closedToMe: expect.stringMatching(/^Your enrolment in this course ended on .*2026/) })
  expect(await reads({ method_enabled: false })).toMatchObject({ closedToMe: 'Your enrolment in this course is not active now.' })
})

test('the ways in show when they open, close and are full', async () => {
  const { t, outsider, courseId } = s
  const method = await s.method('self', {}, { name: 'Open evening' })
  const closed = async (options: object) => {
    await t.db
      .updateTable('enrolment_methods')
      .set({ settings: encrypt(JSON.stringify(options)) })
      .where('id', '=', method.id)
      .execute()
    const page = await joining(outsider)
    return 'self' in page ? page.self : null
  }
  expect(await closed({ opens_at: '2999-01-01 08:00:00' })).toMatchObject({ name: 'Open evening', closed: 'early', opensAt: new Date('2999-01-01T08:00:00Z') })
  expect(await closed({ closes_at: '2020-01-01 08:00:00' })).toMatchObject({ closed: 'late', opensAt: null })
  await t.make.enrolment({ course_id: courseId, method: 'self' })
  expect(await closed({ max_people: 1 })).toMatchObject({ closed: 'full' })
  // Without a key only when the teacher chose that.
  await s.change({ enrolment_key: null })
  await expect(join(outsider, '')).rejects.toMatchObject(wrong({ key: 'Enter the enrolment key.' }))
  expect(await closed({ keyless: true })).toMatchObject({ closed: null, needsKey: false, takesKey: false })
  expect((await join(outsider, '')).joined).toBe(true)
})

test('the key of a group puts somebody into it', async () => {
  const { t, outsider, courseId } = s
  await s.method('self', { group_keys: true })
  const red = await t.make.group({ course_id: courseId, name: 'Red', enrolment_key: encrypt('REDGROUP') })
  await join(outsider, 'redgroup')
  expect(await t.db.selectFrom('group_members').select('user_id').where('group_id', '=', red.id).execute()).toEqual([{ user_id: outsider.id }])
})

test('drafts, courses without a way in and deleted ones do not exist for others', async () => {
  const { t, outsider, teacher, courseId } = s
  const hidden = async (values: Parameters<Scene['change']>[0]) => {
    const old = await s.read()
    await s.change(values)
    for (const call of [() => joining(outsider), () => join(outsider, 'OPENSEA1'), () => t.as(outsider).courses.visit({ courseId, password: '' })])
      await expect(call()).rejects.toMatchObject(notFound)
    await s.change({ is_published: old.is_published, self_enrolment: old.self_enrolment, deleted_at: null })
  }
  await hidden({ is_published: false })
  await hidden({ self_enrolment: false })
  await hidden({ deleted_at: new Date() })
  await t.as(teacher).courses.closeJoining({ courseId })
  await expect(join(outsider, 'OPENSEA1')).rejects.toMatchObject(notFound)
})

test('five wrong tries in a minute, for one person in all courses together', async () => {
  const { t, outsider, student } = s
  const other = await t.make.course(withKey('OTHERKEY'))
  await t.at('2026-01-05 09:00')
  for (const courseId of [s.courseId, other.id, s.courseId, other.id, s.courseId]) await expect(join(outsider, 'WRONG', courseId)).rejects.toMatchObject(notWorking)
  await expect(join(outsider, 'OPENSEA1')).rejects.toMatchObject(tooMany)
  // Somebody else is not stopped by it.
  expect((await join(student, 'OTHERKEY', other.id)).joined).toBe(true)
  await t.at('2026-01-05 09:01:01')
  expect((await join(outsider, 'OPENSEA1')).joined).toBe(true)
})

test('right keys do not count as tries', async () => {
  const { t, outsider } = s
  for (let count = 0; count < 7; count++) {
    const course = await t.make.course(withKey('OPENSEA1'))
    expect((await join(outsider, 'OPENSEA1', course.id)).joined).toBe(true)
  }
})

test('many tries at the same moment give no more guesses', async () => {
  const answers = await Promise.allSettled(Array.from({ length: 12 }, () => join(s.outsider, 'WRONG')))
  const reasons = answers.map((answer) => ((answer as PromiseRejectedResult).reason.cause.fields as { key: string }).key)
  expect(reasons.filter((text) => text.startsWith('That key'))).toHaveLength(5)
})

test('two people who want the last place: one gets it', async () => {
  const { t, outsider } = s
  await s.method('self', { max_people: 1 })
  const answers = await Promise.allSettled([join(outsider, 'OPENSEA1'), join(await t.make.user(), 'OPENSEA1')])
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
})

test('joining twice, or as a teacher, changes nothing', async () => {
  const { teacher, student, courseId } = s
  for (const person of [teacher, student]) {
    const before = await s.enrolmentOf(person)
    expect(await join(person, 'WRONG')).toEqual({ enter: `/courses/${courseId}`, joined: false })
    expect(await s.enrolmentOf(person)).toEqual(before)
  }
})

test('a guest reads the course after the right password, and is in no list', async () => {
  const { t, outsider, courseId } = s
  await s.method('guest', { password: 'low tide' }, { name: 'Look around' })
  const visit = (password: string) => t.as(outsider).courses.visit({ courseId, password })
  // The site has to allow it.
  expect(await joining(outsider)).toMatchObject({ guests: null })
  await expect(visit('low tide')).rejects.toMatchObject(notFound)
  await s.setting({ allow_guest_access: true })
  expect(await joining(outsider)).toMatchObject({ guests: { name: 'Look around', needsPassword: true } })
  expect(JSON.stringify(await joining(outsider))).not.toContain('low tide')

  await expect(visit('')).rejects.toMatchObject(wrong({ password: 'Enter the password.' }))
  await expect(visit('high tide')).rejects.toMatchObject(wrong({ password: 'That password did not work.' }))
  await expect(t.as(outsider).courses.status({ courseId })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await visit(' low tide ')
  expect(await t.as(outsider).courses.status({ courseId })).toBeNull()
  expect(await s.enrolmentOf(outsider)).toBeUndefined()
  // The right one in between gives no more guesses: with the wrong one above these are five.
  for (let count = 0; count < 4; count++) await expect(visit('high tide')).rejects.toMatchObject(wrong({ password: 'That password did not work.' }))
  await expect(visit('low tide')).rejects.toMatchObject(wrong({ password: expect.stringContaining('Too many tries') }))
})

test('guests come in at once when there is no password', async () => {
  await s.method('guest')
  await s.setting({ allow_guest_access: true })
  expect(await joining(s.outsider)).toMatchObject({ guests: { name: 'Guest access', needsPassword: false } })
  await s.t.as(s.outsider).courses.visit({ courseId: s.courseId, password: '' })
})
