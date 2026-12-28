import { beforeEach, expect, test } from 'vitest'
import type { BadgeForm } from '../../shared/reports.ts'
import { type Class, makeClass, queries, refused, type User, wrong } from '../people/class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const picture = (person: User) => c.t.http(person).upload('badge.png', png)
const form: BadgeForm = {
  name: 'Diver',
  description: 'Went under water.',
  tags: '',
  image: null,
  manual: true,
  finish_course: false,
  activities: [],
  needs: 'all',
  message_subject: '',
  message_body: '',
}
const api = (person: User = c.teacher) => c.t.as(person).reports
const make = async (more: Partial<BadgeForm> = {}, person: User = c.teacher, courseId: number | null = c.courseId) =>
  (await api(person).createBadge({ courseId, form: { ...form, image: await picture(person), ...more } })).id
const statusOf = async (id: number) => (await c.t.db.selectFrom('badges').select('status').where('id', '=', id).executeTakeFirst())?.status
const awards = () => c.t.db.selectFrom('badge_awards').selectAll().orderBy('id').execute()

test('every page and every change asks who may do it', async () => {
  const { t, course, courseId } = c
  const { expectRights, student } = await t.everybody(course)
  const everyone = { guest: 'login', stranger: 'ok', student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const inside = { ...everyone, stranger: 404 } as const
  const staff = { ...inside, student: 404, otherStudent: 404, assistant: 404 } as const
  const site = { ...staff, teacher: 404 } as const

  await expectRights((api) => api.reports.myBadges({}), everyone)
  await expectRights((api) => api.reports.badges({ courseId }), inside)
  await expectRights((api) => api.reports.badges({ courseId: null }), site)
  await expectRights((api) => api.reports.newBadge({ courseId }), staff)
  await expectRights((api) => api.reports.newBadge({ courseId: null }), site)
  await expectRights(async (api, person) => api.reports.createBadge({ courseId, form: { ...form, image: person && (await picture(person)) } }), staff)
  await expectRights(async (api, person) => api.reports.createBadge({ courseId: null, form: { ...form, image: person && (await picture(person)) } }), site)

  for (const [who, badge] of [
    [staff, await t.make.badge({ course_id: courseId })],
    [site, await t.make.badge({ course_id: null })],
  ] as const) {
    const award = await t.make.badgeAward({ badge_id: badge.id, user_id: student.id, awarded_by: c.teacher.id })
    const on = { id: badge.id }
    await expectRights((api) => api.reports.badge(on), who)
    await expectRights((api) => api.reports.recipients(on), who)
    await expectRights((api) => api.reports.candidates({ ...on, search: 'Otto' }), who)
    await expectRights(async (api, person) => api.reports.saveBadge({ ...on, form: { ...form, image: person && (await picture(person)) } }), who)
    await expectRights((api) => api.reports.switchBadge({ ...on, on: true }), who)
    await expectRights(async (api) => {
      await t.db.deleteFrom('badge_awards').where('user_id', '=', c.student.id).execute()
      return api.reports.giveBadge({ ...on, userId: c.student.id })
    }, who)
    await expectRights(async (api) => {
      const { id } = await t.make.badgeAward({ badge_id: badge.id, awarded_by: c.teacher.id })
      return api.reports.takeBackBadge({ ...on, awardId: id })
    }, who)
    await expectRights((api) => api.reports.award({ hash: award.hash }), everyone)
    await expectRights(async (api) => api.reports.deleteBadge({ id: (await t.make.badge({ course_id: badge.course_id })).id }), who)
  }
})

test('a teacher makes a badge, gives it by hand and takes it back', async () => {
  const { t, courseId, student, outsider } = c
  const id = await make({ tags: 'Ocean, ocean, Safety', message_subject: 'Well done' })
  const badge = () => api().badge({ id })
  expect(await badge()).toMatchObject({
    name: 'Diver',
    isActive: false,
    isLocked: false,
    canGive: false,
    picture: expect.any(String),
    values: { tags: 'Ocean, Safety', image: null },
  })
  expect((await t.http(student).get((await badge()).picture as string)).statusCode).toBeGreaterThanOrEqual(400)
  await expect(api().giveBadge({ id, userId: student.id })).rejects.toThrow('cannot be given by hand now')

  await api().switchBadge({ id, on: true })
  expect((await t.http(student).get((await badge()).picture as string)).statusCode).toBe(200)
  expect(await api().candidates({ id, search: 'zoe' })).toEqual([{ id: student.id, name: 'Zoe Yang' }])
  await expect(api().candidates({ id, search: 'z' })).rejects.toThrow()
  for (const person of [outsider, c.teacher, await t.make.student(c.course, { suspended_at: new Date() })]) await refused(api().giveBadge({ id, userId: person.id }), 404)
  await api().giveBadge({ id, userId: student.id })
  await refused(api().giveBadge({ id, userId: student.id }), 404)
  expect(await awards()).toMatchObject([{ badge_id: id, user_id: student.id, awarded_by: c.teacher.id }])
  expect(await t.notices(student)).toMatchObject([{ title: 'You earned the badge "Diver"', url: `/badges/${(await awards())[0]?.hash}` }])
  await t.jobs.all()
  expect(await t.mails()).toMatchObject([{ to: student.email, subject: 'Well done' }])

  // People who have it must all have earned it the same way.
  await api().saveBadge({ id, form: { ...form, name: 'Deep diver', manual: false, finish_course: true } })
  expect(await badge()).toMatchObject({ name: 'Deep diver', isLocked: true, isHeld: true, values: { manual: true, finish_course: false } })
  await api().switchBadge({ id, on: false })
  await api().saveBadge({ id, form: { ...form, manual: false } })
  expect((await badge()).values.manual).toBe(true)
  await expect(api().deleteBadge({ id })).rejects.toThrow('cannot be deleted')

  const { people, total } = await api().recipients({ id })
  expect(total).toBe(1)
  expect(people).toMatchObject([{ name: 'Zoe Yang', canTakeBack: true }])
  const foreign = await t.make.badgeAward({ awarded_by: c.teacher.id })
  await refused(api().takeBackBadge({ id, awardId: foreign.id }), 404)
  await api().takeBackBadge({ id, awardId: people[0]?.id as number })
  await api().deleteBadge({ id })
  expect(await statusOf(id)).toBeUndefined()
  expect(await t.db.selectFrom('files').select('id').where('attachable_type', '=', 'badge').execute()).toEqual([])
  expect(courseId).toBe(c.course.id)
})

test('an earned badge cannot be taken back, because it would only return', async () => {
  const { t, courseId, student } = c
  const badge = await t.make.badge({ course_id: courseId })
  const award = await t.make.badgeAward({ badge_id: badge.id, user_id: student.id })
  expect((await api().recipients({ id: badge.id })).people[0]?.canTakeBack).toBe(false)
  await expect(api().takeBackBadge({ id: badge.id, awardId: award.id })).rejects.toThrow('earned the badge')
})

test('a badge needs a picture and a way to earn it, and only activities of its own course', async () => {
  const { t, courseId, student } = c
  const page = await t.make.activity({ course_id: courseId, title: 'Read me', completion_rule: 'viewed' })
  const free = await t.make.activity({ course_id: courseId })
  const foreign = await t.make.activity({ completion_rule: 'viewed' })
  await t.make.activityCompletion({ activity_id: page.id, user_id: student.id })

  expect((await api().newBadge({ courseId })).choices).toEqual([{ value: page.id, label: 'Read me' }])
  expect(await wrong(make({ image: null }))).toEqual({ image: 'Choose an image.' })
  expect(await wrong(make({ image: await c.t.http(c.teacher).upload('badge.pdf', '%PDF-1.4 nothing') }))).toHaveProperty('image')
  expect(await wrong(make({ name: ' ', description: 'x'.repeat(2001) }))).toEqual({ 'form.name': 'Enter a name.', 'form.description': 'Use at most 2000 characters.' })
  for (const { id } of [free, foreign]) expect(await wrong(make({ activities: [id] }))).toHaveProperty('activities')
  expect(await t.db.selectFrom('badges').select('id').execute()).toEqual([])

  const id = await make({ manual: false })
  expect(await wrong(api().switchBadge({ id, on: true }))).toHaveProperty('manual')
  expect(await statusOf(id)).toBe('draft')
  await api().saveBadge({ id, form: { ...form, manual: false, activities: [page.id, page.id], needs: 'any' } })
  expect((await api().badge({ id })).values).toMatchObject({ activities: [page.id], needs: 'any' })
  // Who has done it already gets it at once.
  await api().switchBadge({ id, on: true })
  expect(await awards()).toMatchObject([{ user_id: student.id, awarded_by: null }])

  // Without a way that is left it cannot be switched on again.
  await api().switchBadge({ id, on: false })
  await t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', page.id).execute()
  expect(await wrong(api().switchBadge({ id, on: true }))).toHaveProperty('manual')
})

test('a new picture takes the place of the old one', async () => {
  const { t } = c
  const id = await make()
  const before = (await api().badge({ id })).picture
  await api().saveBadge({ id, form: { ...form, image: await picture(c.teacher) } })
  expect((await api().badge({ id })).picture).not.toBe(before)
  expect(await t.db.selectFrom('files').select('id').where('attachable_type', '=', 'badge').execute()).toHaveLength(1)
  await t.db.deleteFrom('files').where('attachable_type', '=', 'badge').execute()
  expect(await wrong(api().saveBadge({ id, form }))).toEqual({ image: 'Choose an image.' })
})

test('two people who give the same badge at the same moment give it once', async () => {
  const { t, courseId, student } = c
  const other = await t.make.teacher(c.course)
  const badge = await t.make.badge({ course_id: courseId })
  const both = await Promise.allSettled([c.teacher, other].map((person) => api(person).giveBadge({ id: badge.id, userId: student.id })))
  expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await awards()).toHaveLength(1)
  expect(await t.notices(student)).toHaveLength(1)
})

test('a badge of the site goes to anybody, by hand only', async () => {
  const { t, outsider } = c
  const manager = await t.make.manager()
  const id = await make({ finish_course: true, activities: [] }, manager, null)
  expect((await api(manager).badge({ id })).values).toMatchObject({ manual: true, finish_course: false })
  await api(manager).switchBadge({ id, on: true })
  expect(await api(manager).candidates({ id, search: 'olga' })).toEqual([{ id: outsider.id, name: outsider.name }])
  await api(manager).giveBadge({ id, userId: outsider.id })
  const { hash } = (await awards())[0] as { hash: string }
  expect(await api(c.student).award({ hash })).toMatchObject({ to: 'Olga Outside', issuer: expect.stringContaining('Noodle'), isMine: false })
})

test('the list shows learners what they can earn, and staff everything', async () => {
  const { t, courseId, student } = c
  const open = await t.make.activity({ course_id: courseId, title: 'Open' })
  const closed = await t.make.activity({ course_id: courseId, title: 'Not for you', is_visible: false })
  const active = await t.make.badge({ course_id: courseId, name: 'Active', criteria: { course: true, activities: [closed.id, open.id], all: false } })
  await t.make.badge({ course_id: courseId, name: 'Draft', status: 'draft' })
  await t.make.badge({ course_id: courseId, name: 'Ended', status: 'inactive' })
  await t.make.badge({ name: 'Elsewhere' })
  const award = await t.make.badgeAward({ badge_id: active.id, user_id: student.id })

  const seen = await api(student).badges({ courseId })
  expect(seen).toMatchObject({ manages: false, badges: [{ name: 'Active', own: award.hash, details: null, ways: ['Complete the course.', 'Complete any of these: Open.'] }] })
  expect(seen.badges).toHaveLength(1)
  const all = await api().badges({ courseId })
  expect(all.badges.map((badge) => [badge.name, badge.details])).toEqual([
    ['Active', { status: 'active', recipients: 1 }],
    ['Draft', { status: 'draft', recipients: 0 }],
    ['Ended', { status: 'inactive', recipients: 0 }],
  ])
  expect(all.badges[0]?.ways[1]).toBe('Complete any of these: Not for you, Open.')

  const before = await queries(() => api(student).badges({ courseId }))
  for (let i = 0; i < 4; i++) await t.make.badge({ course_id: courseId, criteria: { activities: [open.id] } })
  expect(await queries(() => api(student).badges({ courseId }))).toBe(before)
})

test('people decide who sees the badges they have', async () => {
  const { t, courseId, student, outsider, teacher } = c
  const badge = await t.make.badge({ course_id: courseId, name: '100% dry', tags: ['Ocean'] })
  const { id, hash } = await t.make.badgeAward({ badge_id: badge.id, user_id: student.id })
  await t.make.badgeAward({ badge_id: (await t.make.badge({ name: '100 days' })).id, user_id: student.id })
  await t.make.badgeAward({ badge_id: badge.id, user_id: outsider.id })
  const names = async (search?: string) => (await api(student).myBadges({ search })).badges.map((one) => one.name)

  expect((await names()).sort()).toEqual(['100 days', '100% dry'])
  expect(await names('100%')).toEqual(['100% dry'])
  expect((await api(student).myBadges({})).badges.find((one) => one.id === id)).toMatchObject({ issuer: 'Marine Biology', isPublic: true })
  expect(await api(outsider).award({ hash })).toMatchObject({ name: '100% dry', to: 'Zoe Yang', tags: ['Ocean'], issuer: 'Marine Biology', isMine: false })

  await refused(api(outsider).showBadge({ id, isPublic: false }), 404)
  await api(student).showBadge({ id, isPublic: false })
  await refused(api(outsider).award({ hash }), 404)
  expect(await api(student).award({ hash })).toMatchObject({ isMine: true })
  expect(await api(teacher).award({ hash })).toMatchObject({ to: 'Zoe Yang' })
  await refused(api(student).award({ hash: 'x'.repeat(40) }), 404)

  await api(student).showBadge({ id, isPublic: true })
  await t.db.updateTable('users').set({ erased_at: new Date() }).where('id', '=', student.id).execute()
  await t.db.updateTable('courses').set({ deleted_at: new Date() }).where('id', '=', courseId).execute()
  await t.db.updateTable('badges').set({ status: 'inactive' }).where('id', '=', badge.id).execute()
  expect(await api(outsider).award({ hash })).toMatchObject({ to: null, issuer: expect.stringContaining('Noodle'), isEnded: true })
})
