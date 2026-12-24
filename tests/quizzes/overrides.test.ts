import { compare } from 'bcryptjs'
import { beforeEach, expect, test } from 'vitest'
import type { OverrideInput } from '../../shared/quizzes.ts'
import type { Row } from '../kit/index.ts'
import { makeScene } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const at = (moment: string) => new Date(`${moment.replace(' ', 'T')}Z`)
const nothing: OverrideInput = { who: null, opens_at: null, due_at: null, closes_at: null, minutes: null, attempts: null, password: '', drop_password: false }
const api = () => s.t.as(s.teacher).quizzes
const save = (quiz: { id: number }, typed: Partial<OverrideInput>, kind: 'user' | 'group' = 'user', id: number | null = null) =>
  api().saveOverride({ activityId: quiz.id, kind, id, ...nothing, ...typed })
const all = () => s.t.db.selectFrom('quiz_overrides').selectAll().orderBy('id').execute()
const only = async () => (await all())[0] as Row<'quiz_overrides'>

test('one student gets more time while they are working', async () => {
  const quiz = await s.quiz({ time_limit_minutes: 10 })
  const id = await s.start(quiz)
  await save(quiz, { who: s.student.id, minutes: 30 })
  expect((await s.attempt(id)).expires_at).toEqual(at('2026-02-04 10:30'))
  const list = await api().overrides({ activityId: quiz.id, kind: 'user' })
  expect(list).toMatchObject({ normal: { minutes: 10, has_password: false }, people: [], overrides: [{ name: 'Ada Lovelace', minutes: 30, attempts: null, has_password: false }] })
})

test('a group gets other dates and a password of its own', async () => {
  const quiz = await s.quiz({}, { opens_at: at('2026-02-03 10:00'), closes_at: at('2026-02-05 10:00') })
  const group = await s.t.make.groupOf(s.course, [s.student], { name: 'Late shift' })
  await s.t.db.updateTable('users').set({ timezone: 'Asia/Manila' }).where('id', '=', s.teacher.id).execute()
  await save(quiz, { who: group.id, closes_at: '2026-02-08T10:00', attempts: 0, password: 'late shift' }, 'group')
  const row = await only()
  // Typed in the time zone of the teacher.
  expect(row).toMatchObject({ user_id: null, group_id: group.id, max_attempts: 0, closes_at: at('2026-02-08 02:00') })
  expect(await compare('late shift', row.password as string)).toBe(true)
  const list = await api().overrides({ activityId: quiz.id, kind: 'group' })
  expect(list.overrides[0]).toMatchObject({ name: 'Late shift', has_password: true, typed: { closes_at: '2026-02-08T10:00' } })
  expect(JSON.stringify(list)).not.toContain(row.password)
  await expect(s.start(quiz)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await s.start(quiz, s.student, 'late shift')
})

test('can be changed and deleted, for the same person, and an attempt that runs follows', async () => {
  const quiz = await s.quiz({ time_limit_minutes: 10 })
  await save(quiz, { who: s.student.id, minutes: 20, password: 'secret' })
  const id = await s.start(quiz, s.student, 'secret')
  const { id: overrideId } = await only()
  await save(quiz, { who: 999, minutes: 40 }, 'user', overrideId)
  // An empty password keeps the old one.
  expect(await only()).toMatchObject({ time_limit_minutes: 40, user_id: s.student.id, password: expect.any(String) })
  await save(quiz, { minutes: 40, drop_password: true }, 'user', overrideId)
  expect((await only()).password).toBeNull()
  await api().deleteOverride({ activityId: quiz.id, id: overrideId })
  expect(await all()).toEqual([])
  expect((await s.attempt(id)).expires_at).toEqual(at('2026-02-04 10:10'))
  const events = await s.t.db.selectFrom('audit_events').select('name').where('name', 'like', 'quiz.%').orderBy('id').execute()
  expect(events.map((one) => one.name)).toEqual(['quiz.override_saved', 'quiz.override_saved', 'quiz.override_saved', 'quiz.override_deleted'])
})

test('what makes no sense is refused', async () => {
  const quiz = await s.quiz({}, { opens_at: at('2026-02-05 10:00'), closes_at: at('2026-02-06 10:00') })
  const who = s.student.id
  const wrong = async (typed: Partial<OverrideInput>, field: string) =>
    await expect(save(quiz, typed)).rejects.toMatchObject({ cause: { fields: { [field]: expect.any(String) } } })
  await wrong({ minutes: 5 }, 'who')
  await wrong({ who }, 'who')
  await wrong({ who, closes_at: '2026-02-04T11:00' }, 'closes_at')
  await wrong({ who, due_at: '2026-02-09T10:00' }, 'due_at')
  await wrong({ who, opens_at: 'soon' }, 'opens_at')
  await expect(save(quiz, { who, minutes: -1 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect(await all()).toEqual([])
  await save(quiz, { who, attempts: 2 })
  await wrong({ who, minutes: 5 }, 'who')
  expect(await all()).toHaveLength(1)
})

test('only the attempts of its people change', async () => {
  const quiz = await s.quiz({ time_limit_minutes: 10 })
  const [other, member] = [await s.t.make.student(s.course), await s.t.make.student(s.course)]
  const ids = [await s.start(quiz), await s.start(quiz, other), await s.start(quiz, member)]
  const group = await s.t.make.groupOf(s.course, [member])
  const odd = at('2026-02-04 10:03')
  await s.t.db.updateTable('quiz_attempts').set({ expires_at: odd }).execute()
  const ends = async () => Promise.all(ids.map(async (id) => (await s.attempt(id)).expires_at))
  await save(quiz, { who: s.student.id, minutes: 30 })
  expect(await ends()).toEqual([at('2026-02-04 10:30'), odd, odd])
  await save(quiz, { who: group.id, minutes: 20 }, 'group')
  expect(await ends()).toEqual([at('2026-02-04 10:30'), odd, at('2026-02-04 10:20')])
})

test('opens a quiz early for one, and again after it closed for a group', async () => {
  const soon = await s.quiz({}, { opens_at: at('2026-02-06 10:00'), closes_at: at('2026-02-07 10:00') })
  const other = await s.t.make.student(s.course)
  await save(soon, { who: s.student.id, opens_at: '2026-02-04T09:00' })
  await s.start(soon)
  await expect(s.start(soon, other)).rejects.toMatchObject({ code: 'FORBIDDEN' })

  const closed = await s.quiz({}, { closes_at: at('2026-02-04 09:00') })
  const group = await s.t.make.groupOf(s.course, [other])
  await save(closed, { who: group.id, closes_at: '2026-02-05T10:00' }, 'group')
  await s.start(closed, other)
  await expect(s.start(closed)).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('only people, groups and overrides of this quiz can be reached', async () => {
  const quiz = await s.quiz()
  const elsewhere = await s.t.make.quizOverride({ activity_id: (await s.quiz()).id, user_id: s.student.id, time_limit_minutes: 5 })
  const group = await s.t.make.group({ course_id: (await s.t.make.course()).id })
  const gone = { code: 'NOT_FOUND' }
  await expect(save(quiz, { who: (await s.t.make.user()).id, minutes: 5 })).rejects.toMatchObject(gone)
  await expect(save(quiz, { who: group.id, minutes: 5 }, 'group')).rejects.toMatchObject(gone)
  await expect(save(quiz, { minutes: 6 }, 'user', elsewhere.id)).rejects.toMatchObject(gone)
  await expect(api().deleteOverride({ activityId: quiz.id, id: elsewhere.id })).rejects.toMatchObject(gone)
  expect(await all()).toHaveLength(1)
})
