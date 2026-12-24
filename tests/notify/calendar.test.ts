import { beforeEach, expect, test, vi } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import * as calendar from '../../server/core/calendar.ts'
import { fetchOutside } from '../../server/core/fetch-outside.ts'
import * as groups from '../../server/core/groups.ts'
import { makeScene, type Scene } from '../course/scene.ts'
import { setModules } from '../grades/scene.ts'
import type { Row } from '../kit/index.ts'

vi.mock('../../server/core/fetch-outside.ts', () => ({ fetchOutside: vi.fn() }))
const answers = vi.mocked(fetchOutside)

let s: Scene
let student: Row<'users'>
let teacher: Row<'users'>
beforeEach(async () => {
  setModules()
  answers.mockReset()
  s = await makeScene({ title: 'Marine biology' })
  await s.t.at('2026-03-10 08:00:00')
  student = await s.make.student(s.course, { timezone: 'Australia/Sydney' })
  teacher = await s.make.teacher(s.course, { timezone: 'Australia/Sydney' })
})
const at = (text: string) => new Date(`${text.replace(' ', 'T')}Z`)
const days = (count: number) => new Date(Date.now() + count * 86_400_000)
const seenBy = async (user: Row<'users'>) => (await calendar.entries(s.as(user), days(-30), days(90))).map((entry) => entry.title)
const event = (title: string, more: Parameters<Scene['make']['calendarEvent']>[0]) => s.make.calendarEvent({ title, starts_at: days(1), ...more })
const values = (more: Partial<calendar.EventValues> = {}): calendar.EventValues => ({
  ...{ type: 'user', course_id: null, group_id: null, title: 'Swim', description: null, location: null, starts_at: at('2026-03-11 22:00'), ends_at: null },
  ...more,
})
const stored = () => s.db.selectFrom('calendar_events').selectAll().orderBy('starts_at').execute()
const times = async () => (await stored()).map((row) => row.starts_at.toISOString().slice(0, 16))
const file = (title: string) => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:${title}\nDTSTART:20260312T000000Z\nEND:VEVENT\nEND:VCALENDAR`
const source = { cause: expect.objectContaining({ fields: { source: expect.any(String) } }) }

test('an event repeats at the same time on the clock of the person', async () => {
  await calendar.createEvent(s.as(student), values({ starts_at: at('2026-03-29 22:00'), ends_at: at('2026-03-29 23:30') }), 2)
  // Sydney goes from UTC+11 to UTC+10 on 5 April 2026.
  expect(await times()).toEqual(['2026-03-29T22:00', '2026-04-05T23:00'])
  expect((await stored()).map((row) => row.ends_at)).toEqual([at('2026-03-29 23:30'), at('2026-04-06 00:30')])
})

test('one or all of a repeated event can be changed and deleted', async () => {
  const ctx = s.as(student)
  await calendar.createEvent(ctx, values(), 3)
  const [first, second, third] = await stored()
  if (!first || !second || !third) throw new Error('not three')
  await calendar.changeEvent(ctx, second, values({ title: 'Only this', starts_at: second.starts_at }), false)
  expect((await stored()).map((row) => row.title)).toEqual(['Swim', 'Only this', 'Swim'])
  // At 10:30 in Sydney, each on its own day.
  await calendar.changeEvent(ctx, first, values({ title: 'All', starts_at: at('2026-03-11 23:30') }), true)
  expect((await stored()).map((row) => row.title)).toEqual(['All', 'All', 'All'])
  expect(await times()).toEqual(['2026-03-11T23:30', '2026-03-18T23:30', '2026-03-25T23:30'])
  await calendar.deleteEvent(ctx, third, false)
  expect(await stored()).toHaveLength(2)
  await calendar.deleteEvent(ctx, first, true)
  expect(await stored()).toHaveLength(0)
  await expect(calendar.findEvent(ctx, first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('people see their own, course and site events only', async () => {
  const user_id = teacher.id
  await event('Mine', { user_id: student.id })
  await event('Theirs', { user_id })
  await event('Course', { user_id, type: 'course', course_id: s.course.id })
  await event('Site', { user_id, type: 'site' })
  await event('Other course', { user_id, type: 'course', course_id: (await s.make.course()).id })
  expect((await seenBy(student)).sort()).toEqual(['Course', 'Mine', 'Site'])
  await s.change('courses', s.course.id, { is_published: false })
  expect((await seenBy(student)).sort()).toEqual(['Mine', 'Site'])
  expect((await seenBy(teacher)).sort()).toEqual(['Course', 'Site', 'Theirs'])
  await s.change('courses', s.course.id, { is_published: true })
  await s.db.updateTable('enrolments').set({ status: 'suspended' }).where('user_id', '=', student.id).execute()
  expect((await seenBy(student)).sort()).toEqual(['Mine', 'Site'])

  const hidden = await calendar.entries(s.as(teacher), days(-30), days(90), null, ['site', 'user'])
  expect(hidden.map((entry) => [entry.title, entry.event?.canChange])).toEqual([['Course', true]])
})

test('a group event is for its members, and for staff who see the group', async () => {
  const [assistant, mate] = [await s.make.assistant(s.course), await s.make.student(s.course)]
  const red = await s.make.groupOf(s.course, [student, assistant], { name: 'Red' })
  const blue = await s.make.groupOf(s.course, [mate], { name: 'Blue' })
  for (const { id, name } of [red, blue]) await event(`${name} meets`, { user_id: teacher.id, type: 'group', course_id: s.course.id, group_id: id })
  expect(await seenBy(student)).toEqual(['Red meets'])
  expect(await seenBy(mate)).toEqual(['Blue meets'])
  expect(await seenBy(teacher)).toHaveLength(2)
  expect(await seenBy(assistant)).toHaveLength(2)

  const exported = (events: calendar.ExportOptions['events']) => calendar.exportCalendar(s.as(student), { events, period: 'recent' })
  expect(await exported('groups')).toContain('SUMMARY:Red: Red meets')
  expect(await exported('courses')).not.toContain('Red meets')

  // With separate groups an assistant sees only their own.
  await s.change('courses', s.course.id, { group_mode: 'separate' })
  expect(await seenBy(assistant)).toEqual(['Red meets'])

  // The events go with the group.
  await groups.deleteGroup(s.as(teacher), blue)
  expect((await stored()).map((row) => row.title)).toEqual(['Red meets'])
})

test('dates of activities: due, opens and closes, with the own dates of a student', async () => {
  const essay = (await s.make.assignment({ course_id: s.course.id, section_id: s.section.id, title: 'Kelp essay', due_at: days(3), closes_at: days(5) })) as Activity
  const quiz = (await s.make.quiz({ course_id: s.course.id, section_id: s.section.id, title: 'Reef quiz', opens_at: days(1), due_at: days(2), closes_at: days(2) })) as Activity
  await s.make.assignment({ course_id: s.course.id, section_id: s.section.id, title: 'Hidden', due_at: days(3), is_visible: false })
  const list = async (user: Row<'users'>) => (await calendar.entries(s.as(user), days(-30), days(90))).map((entry) => `${entry.label} ${entry.title}`)
  expect(await list(student)).toEqual(['Opens Reef quiz', 'Due Reef quiz', 'Due Kelp essay', 'Closes Kelp essay'])

  await s.make.assignmentOverride({ activity_id: essay.id, user_id: student.id, due_at: days(10) })
  const due = async (user: Row<'users'>) => (await calendar.deadlines(s.as(user), days(-30), days(9))).map((one) => one.activity.title)
  expect(await due(student)).toEqual(['Reef quiz'])
  expect(await due(teacher)).toEqual(['Reef quiz', 'Kelp essay'])

  // Late, until it is handed in.
  await s.t.at('2026-03-13 08:00:00')
  const state = async (user: Row<'users'>) => (await calendar.deadlines(s.as(user), days(-30), days(0))).map((one) => [one.activity.id, one.done, one.overdue])
  expect(await state(student)).toEqual([[quiz.id, false, true]])
  await s.make.quizAttempt({ activity_id: quiz.id, user_id: student.id, status: 'submitted', submitted_at: new Date() })
  expect(await state(student)).toEqual([[quiz.id, true, false]])
  expect((await state(teacher)).at(0)).toEqual([quiz.id, false, false])
})

test('dates for a group and work handed in by a group count for its members', async () => {
  const mate = await s.make.student(s.course)
  const group = await s.make.groupOf(s.course, [student, mate])
  const place = { course_id: s.course.id, section_id: s.section.id }
  const quiz = await s.make.quiz({ ...place, title: 'Reef quiz', due_at: days(2) })
  await s.make.quizOverride({ activity_id: quiz.id, user_id: null, group_id: group.id, due_at: days(4) })
  const essay = await s.make.assignment({ ...place, title: 'Team essay', due_at: days(3) }, { team_submission: true })
  await s.make.submission({ activity_id: essay.id, user_id: mate.id, group_id: group.id, status: 'submitted' })
  const list = async (user: Row<'users'>) =>
    (await calendar.deadlines(s.as(user), days(0), days(9))).map((one) => [one.activity.title, one.due_at.getTime() === days(4).getTime(), one.done])
  expect(await list(student)).toEqual([
    ['Team essay', false, true],
    ['Reef quiz', true, false],
  ])
  expect(await list(await s.make.student(s.course))).toEqual([
    ['Reef quiz', false, false],
    ['Team essay', false, false],
  ])
})

test('the feed belongs to whoever has the secret, until it is renewed or the person is suspended', async () => {
  await event('Reef; dive', { user_id: student.id })
  await event('Private meeting', { user_id: teacher.id })
  const token = await calendar.calendarToken(s.as(student))
  expect(await calendar.calendarToken(s.as(student))).toBe(token)
  const owner = await calendar.feedOwner(s.as(null), token)
  if (!owner) throw new Error('nobody')
  const text = await calendar.exportCalendar(owner, { events: 'all', period: 'recent' })
  expect(text).toContain('SUMMARY:Reef\\; dive')
  expect(text).not.toContain('Private meeting')

  const renewed = await calendar.calendarToken(s.as(student), true)
  expect(await calendar.feedOwner(s.as(null), token)).toBeNull()
  expect((await calendar.feedOwner(s.as(null), renewed))?.user.id).toBe(student.id)
  await s.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', student.id).execute()
  expect(await calendar.feedOwner(s.as(null), renewed)).toBeNull()
})

test('a calendar is imported, updated and removed', async () => {
  answers.mockResolvedValueOnce(file('First')).mockResolvedValueOnce(file('Second')).mockRejectedValueOnce(new Error('no answer'))
  const work = { name: 'Work', type: 'user', course_id: null, url: 'webcal://calendar.example/work.ics', interval_minutes: 1440 }
  const imported = await calendar.importCalendar(s.as(student), work)
  expect(answers.mock.calls[0]?.[0]).toBe('https://calendar.example/work.ics')
  expect([await seenBy(student), await seenBy(teacher)]).toEqual([['First'], []])
  // Imported events change only through their calendar.
  expect((await calendar.entries(s.as(student), days(-1), days(9)))[0]?.event).toMatchObject({ imported: true, canChange: false })

  await s.t.jobs.run('calendar-imports')
  expect(await seenBy(student)).toEqual(['First'])
  await s.t.at('2026-03-12 08:00:00')
  await s.t.jobs.run('calendar-imports')
  expect(await seenBy(student)).toEqual(['Second'])
  // The old events stay when the address does not answer.
  await s.t.at('2026-03-14 08:00:00')
  await s.t.jobs.run('calendar-imports')
  expect(await seenBy(student)).toEqual(['Second'])

  await calendar.importCalendar(s.as(student), { ...work, name: 'File', url: null }, file('From file'))
  await expect(calendar.importCalendar(s.as(student), { ...work, url: null }, 'hello')).rejects.toMatchObject(source)
  await calendar.removeCalendar(s.as(student), imported)
  expect(await seenBy(student)).toEqual(['From file'])
})

test('the calendar of a course goes when its owner no longer teaches there', async () => {
  answers.mockResolvedValue(file('Lecture'))
  await calendar.importCalendar(s.as(teacher), { name: 'Lectures', type: 'course', course_id: s.course.id, url: 'https://calendar.example/a.ics', interval_minutes: 60 })
  expect(await seenBy(student)).toEqual(['Lecture'])
  await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', teacher.id).execute()
  await s.t.at('2026-03-11 08:00:00')
  await s.t.jobs.run('calendar-imports')
  expect(await seenBy(student)).toEqual([])
  expect(await s.db.selectFrom('calendar_subscriptions').select('id').execute()).toEqual([])
})
