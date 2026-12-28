import { beforeEach, expect, test } from 'vitest'
import { createGroup } from '../../server/core/groups.ts'
import { changeCourse } from '../../server/modules/courses/courses.ts'
import { warnAboutEndings } from '../../server/modules/people/endings.ts'
import { type Class, inDays, makeClass, refused, selfForm, type User, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})
const order = async (by: User = c.teacher) => (await c.as(by).methods({ courseId: c.courseId })).methods.map((method) => method.key)
const method = async (key: string | number) => (await c.as(c.teacher).methods({ courseId: c.courseId })).methods.find((one) => one.key === key)
const flip = (key: 'manual' | 'guest' | 'self' | number, on: boolean, by: User = c.teacher) => c.as(by).switchMethod({ courseId: c.courseId, key, on })
const course = () => c.t.db.selectFrom('courses').selectAll().where('id', '=', c.courseId).executeTakeFirstOrThrow()

test('every procedure asks who may do it', async () => {
  const { t, courseId } = c
  const { expectRights } = await t.everybody(c.course)
  const cohort = await t.make.cohort()
  const editors = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await expectRights((api) => api.people.methods({ courseId }), editors)
  await expectRights((api) => api.people.method({ courseId, key: 'self' }), editors)
  await expectRights((api) => api.people.switchMethod({ courseId, key: 'guest', on: true }), editors)
  await expectRights((api) => api.people.moveMethod({ courseId, key: 'guest', step: 1 }), editors)
  await expectRights((api) => api.people.saveGuest({ courseId, form: { name: '', enabled: true, password: '' } }), editors)
  const form = { name: '', enabled: true, cohort_id: cohort.id, role: 'student', group_id: null } as const
  await expectRights((api) => api.people.saveCohort({ courseId, id: null, form }), editors)
  await expectRights(async (api) => {
    const { id } = await t.make.enrolmentMethod({ course_id: courseId, type: 'cohort' })
    return api.people.deleteCohort({ courseId, id })
  }, editors)
  await expectRights((api) => api.people.saveSelf({ courseId, form: selfForm }), editors)
})

test('every course has three ways in, and looking at them writes nothing', async () => {
  const { t, courseId, teacher } = c
  expect(await c.as(teacher).methods({ courseId })).toMatchObject({
    course: { title: 'Marine Biology', code: 'BIO 101' },
    guestsAllowed: false,
    roles: ['assistant', 'student'],
    methods: [
      { key: 'manual', name: 'Manual enrolments', enabled: true, people: 2, mayChange: false },
      { key: 'guest', name: 'Guest access', enabled: false, people: null, mayChange: true },
      { key: 'self', name: 'Self enrolment (Student)', enabled: false, people: 0, mayChange: true },
    ],
  })
  expect(await t.db.selectFrom('enrolment_methods').selectAll().execute()).toEqual([])

  // Two people who change something for the first time do not make them twice.
  await Promise.all([c.as(teacher).moveMethod({ courseId, key: 'self', step: -1 }), flip('guest', true)])
  expect(await t.db.selectFrom('enrolment_methods').select('type').orderBy('type').execute()).toEqual([{ type: 'guest' }, { type: 'manual' }, { type: 'self' }])
})

test('methods change places', async () => {
  const { courseId, teacher } = c
  const move = (key: 'manual' | 'self', step: -1 | 1) => c.as(teacher).moveMethod({ courseId, key, step })
  await move('self', -1)
  expect(await order()).toEqual(['manual', 'self', 'guest'])
  // Nothing before the first.
  await move('manual', -1)
  expect(await order()).toEqual(['manual', 'self', 'guest'])
  await move('manual', 1)
  expect(await order()).toEqual(['self', 'manual', 'guest'])
})

test('a learner joins with the key, and the settings apply', async () => {
  const { t, outsider } = c
  await t.at('2026-01-05 09:00')
  await c.saveSelf({ duration_days: 30, max_people: 1, welcome_text: 'Hello {name}, this is {course}.' })
  expect(await wrong(c.join(outsider, 'wrong'))).toEqual({ key: 'That key did not work. Check it with your teacher.' })
  await c.join(outsider, ' LetMeIn1 ')
  expect(await c.enrolmentOf(outsider)).toMatchObject({ method: 'self', role: 'student', ends_at: inDays(30) })
  await t.jobs.all()
  expect(await t.notices(outsider)).toEqual([expect.objectContaining({ type: 'course.added', body: 'Hello Olga Outside, this is Marine Biology.' })])

  // The course is full.
  expect(await wrong(c.join(await t.make.user(), 'letmein1'))).toHaveProperty('key')
})

test('the time to join opens and closes', async () => {
  const { t, outsider } = c
  await t.at('2026-01-05 09:00')
  expect(await wrong(c.saveSelf({ opens_at: '2026-01-08T09:00', closes_at: '2026-01-06T09:00' }))).toEqual({ closes_at: 'The end must be after the start.' })
  await c.saveSelf({ opens_at: '2026-01-06T09:00', closes_at: '2026-01-08T09:00' })
  expect(await c.as(c.teacher).method({ courseId: c.courseId, key: 'self' })).toMatchObject({ opens_at: '2026-01-06T09:00', closes_at: '2026-01-08T09:00', key: 'LETMEIN1' })
  expect(await wrong(c.join(outsider, 'letmein1'))).toHaveProperty('key')
  await t.at('2026-01-07 09:00')
  await c.join(await t.make.user(), 'letmein1')
  await t.at('2026-01-09 09:00')
  expect(await wrong(c.join(await t.make.user(), 'letmein1'))).toHaveProperty('key')
})

test('no key is only allowed when the teacher says so', async () => {
  const { outsider } = c
  expect(await wrong(c.saveSelf({ key: '' }))).toEqual({ 'form.key': 'Give a key, or choose that people may join without one.' })
  expect(await wrong(c.saveSelf({ key: 'abc' }))).toEqual({ 'form.key': 'Use at least 6 characters.' })
  await c.saveSelf({ key: '', keyless: true })
  await c.join(outsider)
  expect(await c.opens(outsider)).toBe(true)
})

test('the key of a group puts people in that group, and cannot be the key of the course', async () => {
  const { t, courseId, outsider, teacher } = c
  const red = await createGroup(await t.ctxOf(teacher), courseId, { name: 'Red', enrolment_key: 'REDTEAM' })
  await c.saveSelf()
  expect(await wrong(c.join(outsider, 'redteam'))).toHaveProperty('key')
  expect(await wrong(c.saveSelf({ key: 'redteam' }))).toEqual({ key: 'A group uses this key already. Choose another.' })
  await c.saveSelf({ group_keys: true })
  await c.join(outsider, 'redteam')
  expect(await t.db.selectFrom('group_members').select('user_id').where('group_id', '=', red.id).execute()).toEqual([{ user_id: outsider.id }])
})

test('switching a method off keeps people but gives no access', async () => {
  const { t, courseId, outsider, student } = c
  await c.saveSelf()
  await c.join(outsider, 'letmein1')
  await flip('self', false)
  expect(await c.opens(outsider)).toBe(false)
  expect((await c.enrolmentOf(outsider)).ended_at).toBeNull()
  await refused(t.as(await t.make.user()).courses.joining({ courseId }), 404)

  await flip('self', true)
  expect(await c.opens(outsider)).toBe(true)
  // Everyone added by hand was untouched all along.
  expect(await c.opens(student)).toBe(true)
  expect((await c.audited('enrolment_method.updated')).map((line) => line.data)).toHaveLength(3)
})

test('switching self enrolment on without a key makes one', async () => {
  await flip('self', true)
  expect((await course()).self_enrolment).toBe(true)
  expect((await c.as(c.teacher).method({ courseId: c.courseId, key: 'self' })) as { key: string }).toMatchObject({
    enabled: true,
    allow_new: true,
    key: expect.stringMatching(/^[A-Z2-9]{8}$/),
  })
})

test('people can be kept in while nobody new joins', async () => {
  const { outsider } = c
  await c.saveSelf()
  await c.join(outsider, 'letmein1')
  await c.saveSelf({ allow_new: false, key: '' })
  expect((await course()).self_enrolment).toBe(false)
  expect((await method('self'))?.enabled).toBe(true)
  expect(await c.opens(outsider)).toBe(true)
})

test('only methods of this course, and only those that can be changed', async () => {
  const { t, courseId, teacher } = c
  const cohort = await t.make.cohort()
  const foreign = await t.make.enrolmentMethod({ type: 'cohort' })
  await refused(flip(foreign.id, false), 404)
  await refused(c.as(teacher).method({ courseId, key: foreign.id }), 404)
  await refused(c.as(teacher).deleteCohort({ courseId, id: foreign.id }), 404)
  const form = { name: '', enabled: true, cohort_id: cohort.id, role: 'student', group_id: null } as const
  await refused(c.as(teacher).saveCohort({ courseId, id: foreign.id, form }), 404)
  await expect(c.as(teacher).method({ courseId, key: 'manual' })).rejects.toThrow('This way into the course has no settings.')
  // The number of a fixed one is no way around it.
  await flip('guest', true)
  const { id } = await t.db.selectFrom('enrolment_methods').select('id').where('type', '=', 'manual').executeTakeFirstOrThrow()
  await refused(c.as(teacher).deleteCohort({ courseId, id }), 404)
})

test('a way in that teachers use is for site managers', async () => {
  const { t, courseId, teacher, student } = c
  const manager = await t.make.manager()
  await c.saveSelf()
  await c.set(student, { method: 'self', role: 'teacher' })
  expect((await method('self'))?.mayChange).toBe(false)
  await refused(flip('self', false), 403)
  await refused(c.saveSelf({ enabled: false }), 403)
  // The rest of the form is still open to a teacher.
  await c.saveSelf({ max_people: 5 })
  await flip('self', false, manager)
  expect(await c.opens(student)).toBe(false)

  // The course settings do not let them back in either.
  await changeCourse(await t.ctxOf(teacher), courseId, { self_enrolment: true })
  expect((await method('self'))?.enabled).toBe(false)
  await c.set(student, { role: 'student' })
  await changeCourse(await t.ctxOf(teacher), courseId, { self_enrolment: false })
  await changeCourse(await t.ctxOf(teacher), courseId, { self_enrolment: true })
  expect((await method('self'))?.enabled).toBe(true)
  expect(await c.opens(student)).toBe(true)
})

test('guests need the site, the course and the password', async () => {
  const { t, courseId, outsider, teacher } = c
  const save = (password: string) => c.as(teacher).saveGuest({ courseId, form: { name: '', enabled: true, password } })
  const enter = (password: string) => t.as(outsider).courses.visit({ courseId, password })
  expect(await wrong(save('abc'))).toEqual({ 'form.password': 'Use at least 4 characters.' })
  await save('visit')
  expect(await c.opens(outsider)).toBe(false)
  await c.setting('allow_guest_access', true)
  expect(await c.opens(outsider)).toBe(false)
  expect(await wrong(enter('nope'))).toEqual({ password: 'That password did not work.' })
  await enter('visit')
  expect(await c.as(outsider).standing({ courseId })).toEqual({ trying: null, guest: true, canJoin: false })
  // Nobody sees them in the list, and they do not see it.
  await refused(c.list(outsider), 403)
  expect((await c.list(teacher)).total).toBe(2)

  // A new password asks again.
  await save('changed')
  expect(await c.opens(outsider)).toBe(false)
})

test('keys and passwords are not stored in plain text, and not in the log', async () => {
  const { t, courseId, teacher } = c
  await c.as(teacher).saveGuest({ courseId, form: { name: '', enabled: true, password: 'visit-me' } })
  await c.saveSelf({ key: 'secretkey' })
  const rows = [await t.db.selectFrom('enrolment_methods').selectAll().execute(), await course(), await t.db.selectFrom('audit_events').selectAll().execute()]
  expect(JSON.stringify(rows)).not.toMatch(/visit-me|secretkey/i)
  expect(await c.as(teacher).method({ courseId, key: 'guest' })).toMatchObject({ password: 'visit-me' })
})

test('endings are announced once', async () => {
  const { t, outsider, teacher, student } = c
  await t.at('2026-01-05 09:00')
  await c.saveSelf({ duration_days: 10, notify: 'both', notify_days: 3, welcome: false })
  await c.join(outsider, 'letmein1')
  const ending = async (user: User) => {
    await t.jobs.all()
    return (await t.notices(user)).filter((notice) => notice.type === 'enrolment.ending').map(({ title, url }) => ({ title, url }))
  }
  await t.jobs.run('enrolment-endings')
  expect(await ending(outsider)).toEqual([])

  await t.at('2026-01-13 09:00')
  await Promise.all([warnAboutEndings(t.ctx), warnAboutEndings(t.ctx)])
  await t.jobs.run('enrolment-endings')
  const date = expect.stringMatching(/^Your access ends on .*2026/)
  expect(await ending(outsider)).toEqual([{ title: date, url: `/courses/${c.courseId}` }])
  expect(await ending(teacher)).toEqual([{ title: expect.stringMatching(/^Access for Olga Outside ends on .*2026/), url: `/courses/${c.courseId}/participants` }])
  expect(await ending(student)).toEqual([])
})

test('only teachers are told when the teacher wants that', async () => {
  const { t, outsider, teacher } = c
  await c.saveSelf({ duration_days: 1, notify: 'teachers', notify_days: 3, welcome: false })
  await c.join(outsider, 'letmein1')
  await t.jobs.run('enrolment-endings')
  await t.jobs.all()
  const kinds = async (user: User) => (await t.notices(user)).map((notice) => notice.type)
  expect([await kinds(teacher), await kinds(outsider)]).toEqual([['enrolment.ending'], []])
})

test('a cohort brings people in and suspends who leaves it', async () => {
  const { t, courseId, teacher, student } = c
  const cohort = await t.make.cohort({ name: 'Year 9' })
  const hidden = await t.make.cohort({ name: 'Board', visible: false })
  const [one, two, gone] = [await t.make.user(), await t.make.user(), await t.make.user({ suspended_at: new Date() })]
  for (const person of [one, two, gone, student]) await t.make.cohortMember({ cohort_id: cohort.id, user_id: person.id })
  const red = await t.make.group({ course_id: courseId, name: 'Red' })
  const foreign = await t.make.group()
  const save = (given: object, id: number | null = null, by = teacher) =>
    c.as(by).saveCohort({ courseId, id, form: { name: '', enabled: true, cohort_id: cohort.id, role: 'student', group_id: null, ...given } })

  expect((await c.as(teacher).methods({ courseId })).cohorts.map((row) => row.name)).toEqual(['Year 9'])
  expect(await wrong(save({ cohort_id: hidden.id }))).toEqual({ cohort_id: 'Choose a cohort.' })
  expect(await wrong(save({ role: 'teacher' }))).toEqual({ role: 'You may not give this role.' })
  expect(await wrong(save({ group_id: foreign.id }))).toEqual({ group_id: 'Choose a group.' })
  await save({ group_id: red.id })

  const members = async () => (await t.db.selectFrom('group_members').select('user_id').where('group_id', '=', red.id).orderBy('user_id').execute()).map((row) => row.user_id)
  expect(await members()).toEqual([one.id, two.id])
  expect(await c.enrolmentOf(one)).toMatchObject({ method: 'cohort', role: 'student', status: 'active' })
  expect((await c.enrolmentOf(student)).method).toBe('manual')
  expect((await c.list(teacher)).total).toBe(4)

  await t.db.deleteFrom('cohort_members').where('user_id', '=', one.id).execute()
  await t.jobs.run('cohort-sync')
  expect([(await c.enrolmentOf(one)).status, await c.opens(two)]).toEqual(['suspended', true])
  await t.make.cohortMember({ cohort_id: cohort.id, user_id: one.id })
  await t.jobs.run('cohort-sync')
  expect(await c.opens(one)).toBe(true)

  // Their place in the course is that of the cohort.
  const { id } = await c.enrolmentOf(one)
  await expect(c.as(teacher).end({ courseId, id })).rejects.toThrow('This person is here through a cohort.')
  await expect(c.as(teacher).saveEnrolment({ courseId, id, form: { status: 'suspended' } })).rejects.toThrow('This person is here through a cohort.')
  expect((await c.as(teacher).enrolment({ courseId, id })).fixed).toContain('This person is here through a cohort.')

  const key = (await order()).at(-1) as number
  expect(await method(key)).toMatchObject({ type: 'cohort', name: 'Cohort sync', people: 2 })
  expect(await c.as(teacher).method({ courseId, key })).toMatchObject({ type: 'cohort', cohort_id: cohort.id, role: 'student', group_id: red.id })
  await flip(key, false)
  expect(await c.opens(one)).toBe(false)
  await save({ name: 'Year 9 of 2026' }, key)
  expect(await c.opens(one)).toBe(true)

  await c.as(teacher).deleteCohort({ courseId, id: key })
  expect(await order()).toEqual(['manual', 'guest', 'self'])
  expect(await c.enrolmentOf(one)).toMatchObject({ method_id: null, ended_at: expect.any(Date) })
  expect(await c.opens(student)).toBe(true)
  expect(await members()).toEqual([])
  await t.jobs.run('cohort-sync')
  expect((await c.list(teacher)).total).toBe(2)
})

test('a course in the bin gets nobody from a cohort', async () => {
  const { t, courseId, teacher } = c
  const cohort = await t.make.cohort()
  await c.as(teacher).saveCohort({ courseId, id: null, form: { name: '', enabled: true, cohort_id: cohort.id, role: 'student', group_id: null } })
  await t.db.updateTable('courses').set({ deleted_at: new Date() }).where('id', '=', courseId).execute()
  const { user_id } = await t.make.cohortMember({ cohort_id: cohort.id })
  await t.jobs.run('cohort-sync')
  expect(await t.db.selectFrom('enrolments').selectAll().where('user_id', '=', user_id).execute()).toEqual([])
})
