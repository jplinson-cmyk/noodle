import { beforeEach, expect, test } from 'vitest'
import { changeCourse } from '../../server/modules/courses/courses.ts'
import { ago, showAll } from '../../shared/people.ts'
import { type Class, inDays, makeClass, queries, refused, typed, type User, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})
const enrolAs = { role: 'student', starts_from: 'now', duration: null, unit: 'days' } as const
const many = { status: '', change_starts: false, starts_at: '', change_ends: false, ends_at: '' } as const
const idOf = async (person: { id: number }) => (await c.enrolmentOf(person)).id

test('every procedure asks who may do it', async () => {
  const { t, courseId } = c
  const { expectRights, student, otherStudent, stranger } = await t.everybody(c.course)
  const on = { courseId, id: await idOf(student) }
  const ids = [on.id]
  const reading = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const staff = { ...reading, student: 403, otherStudent: 403 } as const
  const editors = { ...staff, assistant: 403 } as const

  await expectRights((api) => api.people.participants({ courseId }), reading)
  await expectRights((api) => api.people.matching({ courseId }), staff)
  await expectRights((api) => api.people.message({ courseId, ids: [ids[0] as number], text: 'Bring a ruler' }), staff)
  await expectRights((_, person) => t.http(person).post(`/api/courses/${courseId}/participants/csv`, { ids }), staff)
  await expectRights((api) => api.people.search({ courseId, text: 'nobody' }), editors)
  await expectRights((api) => api.people.enrolment(on), editors)
  await expectRights((api) => api.people.saveEnrolment({ ...on, form: { status: 'active' } }), editors)
  await expectRights((api) => api.people.changeMany({ courseId, ids, form: { ...many, status: 'active' } }), editors)
  await expectRights((api) => api.people.changeRole({ ...on, role: 'student' }), editors)
  await expectRights((api) => api.people.groups(on), editors)
  await expectRights((api) => api.people.saveGroups({ ...on, groups: [] }), editors)
  await expectRights((api) => api.people.enrolByEmail({ courseId, ...enrolAs, emails: 'nobody@example.test' }), editors)
  await expectRights((api) => api.people.enrol({ courseId, ...enrolAs, people: [otherStudent.id] }), editors)
  expect(await t.db.selectFrom('enrolments').select('id').where('user_id', '=', stranger.id).execute()).toEqual([])

  const other = await idOf(otherStudent)
  const back = () => c.set(otherStudent, { ended_at: null })
  await expectRights(async (api) => {
    await back()
    return api.people.endMany({ courseId, ids: [other] })
  }, editors)
  await expectRights(async (api) => {
    await back()
    return api.people.end({ courseId, id: other })
  }, editors)
})

test('staff see everything, classmates only names, and only if the site allows it', async () => {
  const { t, courseId, student, teacher } = c
  const assistant = await t.make.assistant(c.course)
  for (const person of [teacher, assistant, await t.make.manager(), await t.make.administrator()]) {
    const { staff, people } = await c.list(person)
    expect(staff).toBe(true)
    expect(people.find((one) => one.userId === student.id)?.details?.email).toBe(student.email)
  }
  const seen = await c.list(student)
  expect(seen).toMatchObject({ staff: false, canEdit: false, roles: [], groups: [] })
  expect(seen.people.map((one) => one.details)).toEqual([null, null, null])
  expect(JSON.stringify(seen)).not.toContain(teacher.email)

  await c.setting('students_see_participants', false)
  await refused(c.list(student), 403)
  const left = await t.make.teacher(c.course)
  await c.set(left, { ended_at: new Date() })
  await refused(c.list(left), 404)
  await refused(t.as(await t.make.teacher(await t.make.course())).people.participants({ courseId }), 404)
})

test('filters work alone, together and as any', async () => {
  const { t, teacher } = c
  await t.at('2026-01-05 09:00')
  const ana = await c.named('Ana Lopez', { status: 'suspended', last_accessed_at: new Date() })
  const ben = await c.named('Ben Stone', { method: 'self', last_accessed_at: inDays(-10) })
  await c.named('Cleo Lamar', { ends_at: inDays(-1), last_accessed_at: new Date() })
  const red = await t.make.groupOf(c.course, [ana, ben], { name: 'Red' })
  const elsewhere = await t.make.group()
  const only = (filters: Parameters<typeof c.names>[1]) => c.names(teacher, { role: 'student', ...filters })

  expect(await only({ status: 'suspended' })).toEqual(['Ana Lopez'])
  expect(await only({ status: 'not_current' })).toEqual(['Cleo Lamar'])
  expect(await only({ status: 'active' })).toEqual(['Ben Stone', 'Zoe Yang'])
  expect(await only({ method: 'self' })).toEqual(['Ben Stone'])
  expect(await only({ group: String(red.id) })).toEqual(['Ana Lopez', 'Ben Stone'])
  expect(await only({ group: 'none' })).toEqual(['Cleo Lamar', 'Zoe Yang'])
  expect(await only({ group: String(elsewhere.id) })).toEqual([])
  expect(await only({ inactive: 7 })).toEqual(['Ben Stone', 'Zoe Yang'])
  expect(await only({ last: 'L' })).toEqual(['Ana Lopez', 'Cleo Lamar'])
  expect(await only({ last: 'L', first: 'C' })).toEqual(['Cleo Lamar'])
  expect(await only({ group: String(red.id), status: 'suspended' })).toEqual(['Ana Lopez'])
  expect(await c.names(teacher, { match: 'any', status: 'suspended', method: 'self' })).toEqual(['Ana Lopez', 'Ben Stone'])
  expect((await c.list(teacher)).total).toBe(5)
  // What makes no sense in the address counts as nothing.
  expect((await c.list(teacher, { status: 'x' as '', inactive: 8, group: 'drop table' })).total).toBe(5)
})

test('initials stand without their accents, and every word of a search counts', async () => {
  const { teacher } = c
  await c.named('Élodie Ångström')
  await c.named('Øystein  Vik')
  expect(await c.names(teacher, { first: 'E' })).toEqual(['Élodie Ångström'])
  expect(await c.names(teacher, { last: 'A' })).toEqual(['Élodie Ångström'])
  expect(await c.names(teacher, { first: 'O', last: 'V' })).toEqual(['Øystein  Vik'])
  expect(await c.names(teacher, { search: 'vik missing' })).toEqual([])
  expect(await c.names(teacher, { search: ' vik  Øyst ' })).toEqual(['Øystein  Vik'])
})

test('wildcards and escapes in the search', async () => {
  const { teacher } = c
  await c.named('Percy 100% Sure')
  await c.named('Percy 1000 Sure')
  expect((await c.names(teacher, { search: 'p_rcy 1' })).toSorted()).toEqual(['Percy 100% Sure', 'Percy 1000 Sure'])
  expect(await c.names(teacher, { search: '100\\%' })).toEqual(['Percy 100% Sure'])
  expect(await c.names(teacher, { search: 'percy\\' })).toEqual([])
})

test('classmates cannot find out what the list hides, not by filters and not from the order', async () => {
  const { student, teacher, t } = c
  await t.db.updateTable('users').set({ name: 'Mia', email: 'm@example.test' }).where('id', '=', student.id).execute()
  await c.named('Ana', {}, { email: 'z@example.test' })
  await c.named('Zed', { last_accessed_at: new Date() }, { email: 'a@example.test' })
  await c.named('Lost', { status: 'suspended' }, { email: 'c@example.test' })
  const by = (user: User, sort: 'email' | 'last_accessed_at', dir: 'asc' | 'desc' = 'asc') => c.names(user, { role: 'student', sort, dir })

  expect(await by(teacher, 'email')).toEqual(['Zed', 'Lost', 'Mia', 'Ana'])
  expect(await by(student, 'email')).toEqual(['Ana', 'Mia', 'Zed'])
  expect(await by(student, 'last_accessed_at')).toEqual(['Ana', 'Mia', 'Zed'])
  // Who never came is the longest away.
  expect((await by(teacher, 'last_accessed_at', 'desc'))[0]).toBe('Zed')
  expect((await by(teacher, 'last_accessed_at')).at(-1)).toBe('Zed')

  expect(await c.names(student, { search: 'z@example.test' })).toEqual([])
  expect(await c.names(student, { status: 'suspended', role: 'student' })).toEqual(['Ana', 'Mia', 'Zed'])
  expect(await c.names(student, { inactive: 1, role: 'student' })).toEqual(['Ana', 'Mia', 'Zed'])
})

test('bulk changes touch only rows of this course that the person may change', async () => {
  const { t, courseId, student, teacher } = c
  const elsewhere = await t.make.enrolment()
  const colleague = await t.make.teacher(c.course, { name: 'Carla Colleague' })
  const method = await t.make.enrolmentMethod({ course_id: courseId, type: 'cohort' })
  const member = await c.named('Coco Cohort', { method: 'cohort', method_id: method.id })
  const ids = [await idOf(student), await idOf(colleague), await idOf(member), elsewhere.id]

  const changed = await c.as(teacher).changeMany({ courseId, ids, form: { ...many, status: 'suspended' } })
  expect(changed).toEqual({ done: 1, skipped: ['Carla Colleague', 'Coco Cohort'] })
  expect((await c.enrolmentOf(student)).status).toBe('suspended')
  expect((await c.enrolmentOf(colleague)).status).toBe('active')

  const ended = await c.as(teacher).endMany({ courseId, ids })
  expect(ended).toEqual({ done: 1, skipped: ['Carla Colleague', 'Coco Cohort'] })
  expect((await c.enrolmentOf(student)).ended_at).not.toBeNull()
  expect((await c.enrolmentOf(colleague)).ended_at).toBeNull()
  const other = await t.db.selectFrom('enrolments').selectAll().where('id', '=', elsewhere.id).executeTakeFirstOrThrow()
  expect(other).toMatchObject({ status: 'active', ended_at: null })
  await expect(c.as(teacher).endMany({ courseId, ids: [elsewhere.id] })).rejects.toThrow('Select at least one person first.')
})

test('a bulk change keeps what was not changed', async () => {
  const { t, courseId, teacher } = c
  await t.at('2026-01-05 09:00')
  const ana = await c.named('Ana', { ends_at: inDays(10) })
  const ben = await c.named('Ben', { starts_at: inDays(20), ends_at: inDays(90) })
  const change = async (form: Partial<Record<keyof typeof many, string | boolean>>) =>
    c.as(teacher).changeMany({ courseId, ids: [await idOf(ana), await idOf(ben)], form: { ...many, ...form } as typeof many })

  expect(await wrong(change({}))).toEqual({ 'form.status': 'Choose at least one thing to change.' })
  await change({ status: 'suspended' })
  expect(await c.enrolmentOf(ana)).toMatchObject({ status: 'suspended', ends_at: inDays(10) })
  expect(await c.enrolmentOf(ben)).toMatchObject({ status: 'suspended', ends_at: inDays(90) })

  // The new end is before the start that Ben has.
  expect(await wrong(change({ change_ends: true, ends_at: typed(inDays(15)) }))).toEqual({
    ends_at: 'Some of these people would then end before they start. Change both dates.',
  })
  expect((await c.enrolmentOf(ana)).ends_at).toEqual(inDays(10))

  await change({ change_ends: true })
  expect(await c.enrolmentOf(ana)).toMatchObject({ status: 'suspended', ends_at: null })
  expect(await c.enrolmentOf(ben)).toMatchObject({ starts_at: inDays(20), ends_at: null })
})

test('a message goes to the ticked people of this course only', async () => {
  const { t, courseId, student, teacher } = c
  const assistant = await t.make.assistant(c.course, { name: 'Asta' })
  const other = await t.make.student(c.course)
  const ids = [await idOf(student), await idOf(assistant), (await t.make.enrolment()).id]
  expect(await wrong(c.as(assistant).message({ courseId, ids, text: ' ' }))).toEqual({ text: 'Write a message.' })
  await c.setting('messaging_enabled', false)
  // Oneself does not count.
  expect(await c.as(assistant).message({ courseId, ids, text: 'Bring a ruler' })).toBe(1)
  await t.jobs.all()
  expect(await t.notices(student)).toEqual([expect.objectContaining({ type: 'course.note', title: 'Asta: Marine Biology', body: 'Bring a ruler' })])
  expect([...(await t.notices(other)), ...(await t.notices(teacher))]).toEqual([])
})

test('people are found by name or address, unless they are in the course or their account is not sure', async () => {
  const { t, courseId, teacher } = c
  await t.make.user({ name: 'Nora New', email: 'nora@example.test' })
  await t.make.user({ name: 'Nora Gone', suspended_at: new Date() })
  await t.make.user({ name: 'Nora Unsure', email_verified_at: null, first_login_at: new Date() })
  await t.make.user({ name: 'Nora Invited', email_verified_at: null, first_login_at: null })
  await c.named('Nora Inside')
  await c.set(await c.named('Nora Left'), { ended_at: new Date() })
  const find = async (text: string) => (await c.as(teacher).search({ courseId, text })).map((one) => one.name)

  expect(await find('nora')).toEqual(['Nora Invited', 'Nora Left', 'Nora New'])
  expect(await find('nora@ new')).toEqual(['Nora New'])
  // Here % is an ordinary character.
  expect(await find('n%a')).toEqual([])
  await expect(find('n')).rejects.toThrow()
})

test('people are enrolled with a start and an end', async () => {
  const { t, courseId, teacher } = c
  await t.at('2026-01-05 09:00')
  const nora = await t.make.user({ name: 'Nora New' })
  expect(await wrong(c.as(teacher).enrol({ courseId, ...enrolAs, people: [] }))).toEqual({ people: 'Choose at least one person.' })
  expect(await wrong(c.as(teacher).enrol({ courseId, ...enrolAs, duration: 0, people: [nora.id] }))).toEqual({ duration: 'Enter a whole number from 1 to 3650.' })
  expect(await c.as(teacher).enrol({ courseId, ...enrolAs, duration: 2, unit: 'weeks', people: [nora.id] })).toBe(1)
  expect(await c.enrolmentOf(nora)).toMatchObject({ method: 'manual', enrolled_by: teacher.id, starts_at: null, ends_at: inDays(14) })
  expect(await c.opens(nora)).toBe(true)
  await t.jobs.all()
  expect(await t.notices(nora)).toEqual([expect.objectContaining({ type: 'course.added', title: 'You now have access to Marine Biology', url: `/courses/${courseId}` })])
  expect((await t.mails()).map((mail) => [mail.to, mail.subject])).toEqual([[nora.email, 'You now have access to Marine Biology']])

  await t.at('2026-01-20 09:00')
  expect(await c.opens(nora)).toBe(false)
})

test('an enrolment can start today in the zone of the teacher, or with the course', async () => {
  const { t, courseId } = c
  await t.at('2026-01-05 20:00')
  await t.db
    .updateTable('courses')
    .set({ starts_at: inDays(3) })
    .where('id', '=', courseId)
    .execute()
  const teacher = await t.make.teacher(c.course, { timezone: 'Asia/Tokyo' })
  const [ana, ben] = [await t.make.user(), await t.make.user()]
  await c.as(teacher).enrol({ courseId, ...enrolAs, starts_from: 'today', duration: 1, people: [ana.id] })
  // It is the 6th there already.
  expect(await c.enrolmentOf(ana)).toMatchObject({ starts_at: new Date('2026-01-05T15:00Z'), ends_at: new Date('2026-01-06T15:00Z') })
  await c.as(teacher).enrol({ courseId, ...enrolAs, starts_from: 'course', duration: 1, people: [ben.id] })
  expect(await c.enrolmentOf(ben)).toMatchObject({ starts_at: inDays(3), ends_at: inDays(4) })
})

test('several addresses at once, and what happened to each', async () => {
  const { t, courseId, teacher, student } = c
  const first = await t.make.user({ email: 'new@example.test' })
  const second = await t.make.user({ email: 'second@example.test' })
  await t.make.user({ email: 'gone@example.test', suspended_at: new Date() })
  const emails = `New@Example.test, second@example.test;new@example.test\nnobody@example.test not-an-email gone@example.test ${student.email}`

  expect(await c.as(teacher).enrolByEmail({ courseId, ...enrolAs, emails })).toEqual({
    added: ['new@example.test', 'second@example.test'],
    already: [student.email],
    unknown: ['nobody@example.test', 'not-an-email', 'gone@example.test'],
  })
  await t.jobs.all()
  expect([(await t.notices(first)).length, (await t.notices(second)).length, (await t.notices(student)).length]).toEqual([1, 1, 0])
  expect(await c.audited('enrolment.added')).toHaveLength(2)

  expect(await wrong(c.as(teacher).enrolByEmail({ courseId, ...enrolAs, emails: ' ' }))).toEqual({ emails: 'Type at least one email address.' })
  const tooMany = Array.from({ length: 201 }, (_, i) => `a${i}@example.test`).join(' ')
  expect(await wrong(c.as(teacher).enrolByEmail({ courseId, ...enrolAs, emails: tooMany }))).toEqual({ emails: 'Add up to 200 addresses at a time.' })
})

test('teachers add students and assistants, only site managers add teachers', async () => {
  const { t, courseId, teacher, outsider } = c
  const add = (by: User, role: 'teacher' | 'assistant') => c.as(by).enrol({ courseId, ...enrolAs, role, people: [outsider.id] })
  expect((await c.list(teacher)).roles).toEqual(['assistant', 'student'])
  await refused(add(teacher, 'teacher'), 403)
  await refused(c.as(teacher).enrolByEmail({ courseId, ...enrolAs, role: 'teacher', emails: outsider.email }), 403)
  await add(teacher, 'assistant')
  expect((await c.enrolmentOf(outsider)).role).toBe('assistant')

  const manager = await t.make.manager()
  const other = await t.make.user()
  expect((await c.list(manager)).roles).toEqual(['teacher', 'assistant', 'student'])
  await c.as(manager).enrol({ courseId, ...enrolAs, role: 'teacher', people: [other.id] })
  expect((await c.enrolmentOf(other)).role).toBe('teacher')
})

test('a student in a draft is told when it is published, staff at once', async () => {
  const { t, courseId } = c
  await t.db.updateTable('courses').set({ is_published: false }).where('id', '=', courseId).execute()
  const manager = await t.make.manager()
  const [learner, helper] = [await t.make.user(), await t.make.user()]
  await c.as(manager).enrol({ courseId, ...enrolAs, people: [learner.id] })
  await c.as(manager).enrol({ courseId, ...enrolAs, role: 'assistant', people: [helper.id] })
  await t.jobs.all()
  expect([(await t.notices(learner)).length, (await t.notices(helper)).length]).toEqual([0, 1])

  await changeCourse(await t.ctxOf(manager), courseId, { is_published: true })
  await t.jobs.all()
  expect([(await t.notices(learner)).length, (await t.notices(helper)).length]).toEqual([1, 1])
})

test('two people who enrol somebody at the same moment do it once', async () => {
  const { t, courseId, teacher, outsider } = c
  const second = await t.make.teacher(c.course)
  const add = (by: User) => c.as(by).enrol({ courseId, ...enrolAs, people: [outsider.id] })
  expect((await Promise.all([add(teacher), add(second)])).toSorted()).toEqual([0, 1])

  // The same when they come back.
  await c.as(teacher).end({ courseId, id: await idOf(outsider) })
  expect((await Promise.all([add(teacher), add(second)])).toSorted()).toEqual([0, 1])
  expect(await c.audited('enrolment.added')).toHaveLength(2)
})

test('suspending and dates decide who gets in', async () => {
  const { t, courseId, student, teacher } = c
  await t.at('2026-01-05 09:00')
  const id = await idOf(student)
  const save = (form: { status: 'active' | 'suspended'; starts_at?: string; ends_at?: string }) => c.as(teacher).saveEnrolment({ courseId, id, form })
  await save({ status: 'suspended' })
  expect(await c.opens(student)).toBe(false)
  expect(await wrong(save({ status: 'active', starts_at: typed(inDays(1)), ends_at: typed(new Date()) }))).toEqual({ ends_at: 'The end must be after the start.' })

  await save({ status: 'active', starts_at: '2026-01-04T00:00', ends_at: '2026-01-09T12:30' })
  expect(await c.opens(student)).toBe(true)
  expect(await c.as(teacher).enrolment({ courseId, id })).toMatchObject({
    name: 'Zoe Yang',
    fixed: null,
    method: 'Manual enrolments',
    enrolledBy: null,
    status: 'active',
    starts_at: '2026-01-04T00:00',
    ends_at: '2026-01-09T12:30',
  })
  // Another end is worth another warning.
  await c.set(student, { expiry_warned_at: new Date() })
  await save({ status: 'active', starts_at: '', ends_at: '' })
  expect(await c.enrolmentOf(student)).toMatchObject({ starts_at: null, ends_at: null, expiry_warned_at: null })
  expect(await c.audited('enrolment.updated')).toHaveLength(3)
})

test('saving an enrolment as it was read changes nothing', async () => {
  const { courseId, student, teacher } = c
  const id = await idOf(student)
  // Who joined with a key has an end with seconds, which the field does not show.
  const ends_at = new Date('2031-03-04T10:20:45Z')
  await c.set(student, { ends_at, expiry_warned_at: ends_at })
  const { status, starts_at, ends_at: shown } = await c.as(teacher).enrolment({ courseId, id })
  await c.as(teacher).saveEnrolment({ courseId, id, form: { status, starts_at, ends_at: shown } })
  expect(await c.enrolmentOf(student)).toMatchObject({ ends_at, expiry_warned_at: ends_at })
  expect(await c.audited('enrolment.updated')).toEqual([])
})

test('teachers change the roles of students and assistants only', async () => {
  const { t, courseId, student, teacher } = c
  const colleague = await t.make.teacher(c.course)
  const give = async (by: User, to: User, role: 'teacher' | 'assistant' | 'student') => c.as(by).changeRole({ courseId, id: await idOf(to), role })
  await give(teacher, student, 'assistant')
  expect(await c.audited('enrolment.role_changed')).toEqual([expect.objectContaining({ course_id: courseId, user_id: teacher.id, subject_id: student.id })])
  await refused(give(teacher, student, 'teacher'), 403)
  await refused(give(teacher, colleague, 'student'), 403)
  await refused(c.as(teacher).end({ courseId, id: await idOf(colleague) }), 403)
  expect((await c.list(teacher)).people.find((one) => one.userId === colleague.id)?.details?.roles).toEqual([])

  await give(await t.make.manager(), colleague, 'student')
  expect((await c.enrolmentOf(colleague)).role).toBe('student')
})

test('who has not confirmed their address stays a student', async () => {
  const { courseId, teacher } = c
  const unsure = await c.named('Una Unsure', {}, { email_verified_at: null, first_login_at: new Date() })
  expect((await c.list(teacher)).people.find((one) => one.userId === unsure.id)?.details?.roles).toEqual(['student'])
  await refused(c.as(teacher).changeRole({ courseId, id: await idOf(unsure), role: 'assistant' }), 403)
  expect((await c.enrolmentOf(unsure)).role).toBe('student')
})

test('somebody who leaves loses access and groups, and comes back to the same row', async () => {
  const { t, courseId, student, teacher } = c
  const red = await t.make.groupOf(c.course, [student])
  const id = await idOf(student)
  expect(await c.as(teacher).end({ courseId, id })).toEqual({ name: 'Zoe Yang' })
  expect(await c.opens(student)).toBe(false)
  expect(await c.names(teacher)).toEqual(['Theo Teacher'])
  expect(await t.db.selectFrom('group_members').selectAll().where('group_id', '=', red.id).execute()).toEqual([])
  expect(await c.audited('enrolment.ended')).toHaveLength(1)
  await refused(c.as(teacher).end({ courseId, id }), 404)

  await c.as(teacher).enrol({ courseId, ...enrolAs, people: [student.id] })
  expect(await c.enrolmentOf(student)).toMatchObject({ id, ended_at: null })
})

test('an enrolment of another course is not found', async () => {
  const { t, courseId, teacher } = c
  const { id } = await t.make.enrolment()
  const people = c.as(teacher)
  await refused(people.changeRole({ courseId, id, role: 'assistant' }), 404)
  await refused(people.end({ courseId, id }), 404)
  await refused(people.enrolment({ courseId, id }), 404)
  await refused(people.saveEnrolment({ courseId, id, form: { status: 'suspended' } }), 404)
  await refused(people.groups({ courseId, id }), 404)
  await refused(people.saveGroups({ courseId, id, groups: [] }), 404)
})

test('groups are changed from the list, and groups of other courses count for nothing', async () => {
  const { t, courseId, student, teacher } = c
  const red = await t.make.groupOf(c.course, [student], { name: 'Red' })
  const blue = await t.make.group({ course_id: courseId, name: 'Blue' })
  const foreign = await t.make.group({ name: 'Foreign' })
  const on = { courseId, id: await idOf(student) }
  expect(await c.as(teacher).groups(on)).toEqual({
    name: 'Zoe Yang',
    groups: [
      { id: blue.id, name: 'Blue' },
      { id: red.id, name: 'Red' },
    ],
    member: [red.id],
  })
  await c.as(teacher).saveGroups({ ...on, groups: [blue.id, foreign.id] })
  const now = await t.db.selectFrom('group_members').select('group_id').where('user_id', '=', student.id).execute()
  expect(now).toEqual([{ group_id: blue.id }])
})

test('who may know of a group is kept on the list', async () => {
  const { t, student, teacher } = c
  const mate = await c.named('Mate')
  for (const visibility of ['all', 'members', 'own', 'none']) await t.make.groupOf(c.course, [mate], { name: `Team ${visibility}`, visibility })
  const seen = async (by: User) => (await c.list(by)).people.find((one) => one.userId === mate.id)?.groups
  expect(await seen(student)).toEqual(['Team all'])
  expect(await seen(mate)).toEqual(['Team all', 'Team members', 'Team own'])
  expect(await seen(teacher)).toEqual(['Team all', 'Team members', 'Team none', 'Team own'])
})

test('separate groups limit the list of people who do not teach', async () => {
  const { t, courseId, student, teacher } = c
  await t.db.updateTable('courses').set({ group_mode: 'separate' }).where('id', '=', courseId).execute()
  const mate = await c.named('Mate Inside')
  const outside = await c.named('Other Outside')
  const assistant = await t.make.assistant(c.course, { name: 'Asta Assistant' })
  await t.make.groupOf(c.course, [student, mate])
  expect(await c.names(student)).toEqual(['Mate Inside', 'Zoe Yang'])
  expect(await c.names(assistant)).toEqual(['Asta Assistant'])
  expect(await c.names(teacher)).toContain('Other Outside')
  // Not by naming the row either.
  await expect(c.as(assistant).message({ courseId, ids: [await idOf(outside)], text: 'Hello' })).rejects.toThrow('Select at least one person first.')
})

test('the table downloads without formulas', async () => {
  const { t, courseId, student, teacher } = c
  await t.db.updateTable('users').set({ name: '=SUM(A1)' }).where('id', '=', student.id).execute()
  await t.make.groupOf(c.course, [student], { name: 'Red' })
  const ids = [await idOf(student), (await t.make.enrolment()).id]
  const get = (format: string) => t.http(teacher).post(`/api/courses/${courseId}/participants/${format}`, { ids })

  const csv = await get('csv')
  expect(csv.headers['content-disposition']).toContain('bio-101-participants.csv')
  expect(csv.body).toContain("'=SUM(A1)")
  expect(csv.body).toContain(student.email)
  expect((await get('xlsx')).body.startsWith('PK')).toBe(true)
  expect((await get('html')).body).toContain('<td>=SUM(A1)</td>')
  expect((await get('json')).json()).toEqual([{ Name: '=SUM(A1)', Email: student.email, Role: 'Student', Groups: 'Red', 'Last access to course': 'Never', Status: 'Active' }])
  expect((await get('exe')).statusCode).toBe(404)
  expect(await c.audited('participants.downloaded')).toHaveLength(4)
})

test('everyone is selected in a very large course', async () => {
  const { t, courseId, teacher } = c
  const count = showAll + 5
  const users = await t.db
    .insertInto('users')
    .values(Array.from({ length: count }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@example.test`, password: 'x' })))
    .returning('id')
    .execute()
  await t.db
    .insertInto('enrolments')
    .values(users.map(({ id }) => ({ course_id: courseId, user_id: id, role: 'student' })))
    .execute()

  const { total, people, perPage } = await c.list(teacher, { search: 'person', everyone: true })
  expect([total, people.length, perPage]).toEqual([count, showAll, showAll])
  const ids = await c.as(teacher).matching({ courseId, search: 'person' })
  expect(ids).toHaveLength(count)
  const file = await t.http(teacher).post(`/api/courses/${courseId}/participants/csv`, { ids })
  expect(file.body.trim().split('\n')).toHaveLength(count + 1)
})

test('the list asks as many questions for many people', async () => {
  const { t, teacher } = c
  const assistant = await t.make.assistant(c.course)
  for (const person of [teacher, assistant]) {
    const count = () => queries(() => c.list(person))
    await count()
    const few = await count()
    for (let i = 0; i < 8; i++) await t.make.groupOf(c.course, [await t.make.student(c.course)])
    expect(await count()).toBe(few)
  }
})

test('opening a page of the course is noted at most once in five minutes', async () => {
  const { t, courseId, student, outsider } = c
  const forum = await t.make.forum({ course_id: courseId })
  const hidden = await t.make.forum({ course_id: courseId, is_visible: false })
  const visit = (activityId: number | null, by = student) => c.as(by).visit({ courseId, activityId })
  const last = async () => (await c.enrolmentOf(student)).last_accessed_at?.toISOString().slice(11, 16)
  await t.at('2026-01-05 09:00')
  await visit(null)
  expect(await last()).toBe('09:00')
  await t.at('2026-01-05 09:02')
  await visit(null)
  expect(await last()).toBe('09:00')
  await visit(forum.id)
  expect(await last()).toBe('09:02')
  expect(await t.db.selectFrom('recent_items').select('activity_id').execute()).toEqual([{ activity_id: forum.id }])
  await t.at('2026-01-05 09:06')
  // What somebody may not open leaves no trace.
  await visit(hidden.id)
  await visit(null, outsider)
  expect(await last()).toBe('09:02')
  expect(await c.audited('course.viewed')).toEqual([expect.objectContaining({ user_id: student.id, course_id: courseId })])
  await visit(null)
  expect(await last()).toBe('09:06')
})

test('how long ago something was', () => {
  const now = Date.parse('2026-01-05T09:00:00Z')
  const seconds = [5, 60, 7200, 86_400, 8 * 86_400, 400 * 86_400]
  expect(seconds.map((past) => ago(new Date(now - past * 1000), now))).toEqual(['just now', '1 minute ago', '2 hours ago', '1 day ago', '1 week ago', '1 year ago'])
})
