import { beforeEach, expect, test, vi } from 'vitest'
import { fetchOutside } from '../../server/core/fetch-outside.ts'
import { deleteGroup } from '../../server/core/groups.ts'
import { type EventForm, type EventKind, exportQuery, type ImportForm } from '../../shared/home.ts'
import { type Kit, makeKit, type Row } from '../kit/index.ts'

vi.mock('../../server/core/fetch-outside.ts', async (original) => ({ ...(await original<object>()), fetchOutside: vi.fn() }))
const answers = vi.mocked(fetchOutside)

let t: Kit
let course: Row<'courses'>
let student: Row<'users'>
let teacher: Row<'users'>
beforeEach(async () => {
  answers.mockReset()
  t = await makeKit()
  await t.at('2026-03-10 08:00:00')
  course = await t.make.course({ title: 'Marine biology' })
  student = await t.make.student(course, { timezone: 'Australia/Sydney' })
  teacher = await t.make.teacher(course, { timezone: 'Australia/Sydney' })
})

const form = (more: Partial<EventForm> = {}): EventForm => ({
  ...{ title: 'Notice', starts_at: '2026-03-12T09:00', type: 'user', course_id: null, group_id: null, description: '', location: '' },
  ...{ duration: 'none', ends_at: null, minutes: null, repeat: false, weeks: null, whole_series: false },
  ...more,
})
const save = (user: Row<'users'>, more: Partial<EventForm> = {}, id: number | null = null) => t.as(user).home.saveEvent({ id, form: form(more) })
const stored = () => t.db.selectFrom('calendar_events').selectAll().orderBy('starts_at').orderBy('id').execute()
type Asked = Partial<Parameters<ReturnType<Kit['as']>['home']['calendar']>[0]>
const page = (user: Row<'users'>, asked: Asked = {}) => t.as(user).home.calendar({ view: 'month', month: '', day: '', courseId: null, hidden: null, ...asked })
const seen = async (user: Row<'users'>, asked: Asked = {}) =>
  Object.entries((await page(user, asked)).days).flatMap(([day, list]) => list.map((entry) => `${day} ${entry.label ? `${entry.label} ` : ''}${entry.title}`))
const wrong = (field: string) => ({ cause: expect.objectContaining({ fields: { [field]: expect.any(String) } }) })
const times = (at: Date | null | undefined) => at?.toISOString().slice(0, 16)

test('an event is kept in UTC and repeats at the same local time', async () => {
  await save(student, { title: 'Reef dive', starts_at: '2026-03-30T09:00', duration: 'minutes', minutes: 90, repeat: true, weeks: 2 })
  // Sydney goes from UTC+11 to UTC+10 on 5 April 2026.
  expect((await stored()).map((row) => [times(row.starts_at), times(row.ends_at)])).toEqual([
    ['2026-03-29T22:00', '2026-03-29T23:30'],
    ['2026-04-05T23:00', '2026-04-06T00:30'],
  ])
})

test('the form starts with the next full hour, and says what this person may add', async () => {
  await t.make.groupOf(course, [student], { name: 'Red' })
  const of = async (user: Row<'users'>, day: string | null = null) => {
    const { values, types, courses, groups } = await t.as(user).home.eventForm({ id: null, day })
    return { at: values.starts_at, types: Object.keys(types), courses: courses.map(({ title }) => title), groups: groups.map(({ title }) => title) }
  }
  // It is 19:00 in Sydney.
  expect(await of(student)).toEqual({ at: '2026-03-10T20:00', types: ['user'], courses: [], groups: [] })
  expect(await of(teacher, '2026-04-01')).toEqual({ at: '2026-04-01T20:00', types: ['user', 'group', 'course'], courses: ['Marine biology'], groups: ['Marine biology: Red'] })
  expect((await of(await t.make.manager())).types).toEqual(['user', 'group', 'course', 'site'])
})

test('mistakes are said at their field', async () => {
  await expect(save(student, { title: ' ' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(save(student, { starts_at: 'tomorrow' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(save(teacher, { type: 'course' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(save(student, { duration: 'until', ends_at: '2026-03-12T08:00' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(save(student, { repeat: true, weeks: 53 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  // The clocks go back at three: from 02:30 to 03:00 can only be the first 02:30.
  await save(student, { starts_at: '2026-04-05T02:30', duration: 'until', ends_at: '2026-04-05T03:00' })
  expect(await stored()).toHaveLength(1)
})

test('who may add which event', async () => {
  const all = await t.everybody(course)
  const own = { group_id: all.group.id, type: 'group' as EventKind }
  const inCourse = { course_id: course.id, type: 'course' as EventKind }
  const add = (more: Partial<EventForm>) => (api: ReturnType<Kit['as']>) => api.home.saveEvent({ id: null, form: form(more) })
  const guest = 'login'
  await all.expectRights(add({}), { guest, stranger: 'ok', student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' })
  await all.expectRights(add(inCourse), { guest, stranger: 404, student: 403, otherStudent: 403, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' })
  await all.expectRights(add(own), { guest, stranger: 404, student: 403, otherStudent: 403, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' })
  await all.expectRights(add({ type: 'site' }), { guest, stranger: 403, student: 403, otherStudent: 403, assistant: 403, teacher: 403, manager: 'ok', administrator: 'ok' })
  // With separate groups an assistant works only with their own.
  await expect(save(all.assistant, { ...own, group_id: all.otherGroup.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(save(all.teacher, { ...own, group_id: 999_999 })).rejects.toThrow()
  expect((await stored()).filter((row) => row.type === 'group').every((row) => row.course_id === course.id && row.group_id === all.group.id)).toBe(true)
})

test('who may change an event', async () => {
  const all = await t.everybody(course)
  const [mine, shared, imported] = [
    await t.make.calendarEvent({ user_id: all.student.id }),
    await t.make.calendarEvent({ user_id: all.teacher.id, type: 'course', course_id: course.id }),
    await t.make.calendarEvent({ user_id: all.student.id, subscription_id: (await t.make.calendarSubscription({ user_id: all.student.id })).id }),
  ]
  const open = (id: number) => (api: ReturnType<Kit['as']>) => api.home.eventForm({ id, day: null })
  const change = (id: number) => (api: ReturnType<Kit['as']>) => api.home.saveEvent({ id, form: form({ title: 'New' }) })
  const nobody = { guest: 'login', stranger: 404, student: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const
  for (const call of [open(mine.id), change(mine.id)]) await all.expectRights(call, { ...nobody, student: 'ok' })
  const staff = { ...nobody, student: 403, otherStudent: 403, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  for (const call of [open(shared.id), change(shared.id)]) await all.expectRights(call, staff)
  // Its kind and its course stay what they were.
  expect((await stored()).find((row) => row.id === shared.id)).toMatchObject({ title: 'New', type: 'course', course_id: course.id })
  await all.expectRights(change(imported.id), { ...nobody, student: 403 })

  const remove = (id: number) => (api: ReturnType<Kit['as']>) => api.home.deleteEvent({ id, wholeSeries: true })
  await expect(remove(shared.id)(t.as(all.student))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(remove(mine.id)(t.as(all.administrator))).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await remove(mine.id)(t.as(all.student))
  await remove(shared.id)(t.as(all.teacher))
  expect((await stored()).map((row) => row.id)).toEqual([imported.id])
})

test('a group event is for its members and for staff who see the group', async () => {
  const mate = await t.make.student(course)
  const assistant = await t.make.assistant(course)
  const red = await t.make.groupOf(course, [student, assistant], { name: 'Red' })
  const blue = await t.make.groupOf(course, [mate], { name: 'Blue' })
  for (const [group, title] of [
    [red, 'Red meets'],
    [blue, 'Blue meets'],
  ] as const)
    await save(teacher, { title, type: 'group', group_id: group.id })
  const titles = async (user: Row<'users'>, hidden: EventKind[] | null = null) =>
    Object.values((await page(user, { hidden })).days)
      .flat()
      .map((entry) => entry.title)
      .sort()
  expect(await Promise.all([student, mate, teacher, assistant].map((user) => titles(user)))).toEqual([
    ['Red meets'],
    ['Blue meets'],
    ['Blue meets', 'Red meets'],
    ['Blue meets', 'Red meets'],
  ])
  expect(await titles(await t.make.user())).toEqual([])
  expect(await titles(student, ['group'])).toEqual([])
  const file = async (events: string) => (await t.http(student).get(`/calendar/export/download?events=${events}&period=custom&back=0&ahead=9`)).body
  expect(await file('groups')).toContain('Red: Red meets')
  expect(await file('courses')).not.toContain('Red meets')

  await t.db.updateTable('courses').set({ group_mode: 'separate' }).execute()
  expect([await titles(assistant), await titles(teacher)]).toEqual([['Red meets'], ['Blue meets', 'Red meets']])
  // Its events go with the group, and nobody sees one after leaving the course.
  await deleteGroup(t.ctx, blue)
  expect((await stored()).map((row) => row.title)).toEqual(['Red meets'])
  await t.db.updateTable('enrolments').set({ status: 'suspended' }).where('user_id', '=', student.id).execute()
  expect(await titles(student)).toEqual([])
})

test('one or all of a repeated event', async () => {
  await save(student, { title: 'Swim', repeat: true, weeks: 3, location: 'Pool' })
  const [first, second, third] = (await stored()).map((row) => row.id) as [number, number, number]
  expect(await t.as(student).home.eventForm({ id: second, day: null })).toMatchObject({
    repeats: true,
    kind: 'User',
    values: { starts_at: '2026-03-19T09:00', location: 'Pool', duration: 'none' },
  })
  const titles = async () => (await stored()).map((row) => row.title)
  await save(student, { title: 'Only this', starts_at: '2026-03-19T09:00' }, second)
  expect(await titles()).toEqual(['Swim', 'Only this', 'Swim'])
  await save(student, { title: 'All', starts_at: '2026-03-12T10:30', whole_series: true }, first)
  expect(await titles()).toEqual(['All', 'All', 'All'])
  expect(times((await stored()).at(-1)?.starts_at)).toBe('2026-03-25T23:30')
  await t.as(student).home.deleteEvent({ id: third, wholeSeries: false })
  expect(await titles()).toHaveLength(2)
  await t.as(student).home.deleteEvent({ id: first, wholeSeries: true })
  expect(await titles()).toEqual([])
})

test('a month, a day and what comes next', async () => {
  await t.make.calendarEvent({ title: 'Reef dive', user_id: student.id, starts_at: new Date('2026-03-12T01:00:00Z') })
  // Three days on the clock of Sydney, and not the day that begins when it ends.
  await t.make.calendarEvent({ title: 'Camp', user_id: student.id, starts_at: new Date('2026-03-13T22:00:00Z'), ends_at: new Date('2026-03-16T13:00:00Z') })
  await t.make.assignment({ course_id: course.id, title: 'Kelp essay', due_at: new Date('2026-03-13T01:00:00Z') })
  await t.make.assignment({ course_id: course.id, title: 'In May', due_at: new Date('2026-05-13T01:00:00Z') })
  await t.make.assignment({ course_id: course.id, title: 'Hidden', due_at: new Date('2026-03-13T01:00:00Z'), is_visible: false })

  const march = await page(student)
  expect(march).toMatchObject({ view: 'month', today: '2026-03-10', current: '2026-03-01', before: '2026-02-01', after: '2026-04-01', courses: [{ title: 'Marine biology' }] })
  expect([march.weeks.length, march.weeks[0]?.[0], march.weeks.at(-1)?.at(-1)]).toEqual([6, '2026-02-23', '2026-04-05'])
  expect(await seen(student)).toEqual(['2026-03-12 Reef dive', '2026-03-13 Due Kelp essay', '2026-03-14 Camp', '2026-03-15 Camp', '2026-03-16 Camp'])
  expect(await seen(student, { month: '2026-05' })).toEqual(['2026-05-13 Due In May'])
  for (const month of ['2026-13', 'x', '9999-01', '2026-03-01; drop']) expect((await page(student, { month })).current).toBe('2026-03-01')

  expect(await page(student, { view: 'nonsense' })).toMatchObject({ view: 'month', current: '2026-03-01' })
  expect(await seen(student, { view: 'day', day: '2026-03-12' })).toEqual(['2026-03-12 Reef dive'])
  expect(await page(student, { view: 'day', day: 'nonsense' })).toMatchObject({ current: '2026-03-10', before: '2026-03-09', days: {} })
  expect(await seen(student, { view: 'upcoming' })).toEqual(['2026-03-12 Reef dive', '2026-03-13 Due Kelp essay', '2026-03-14 Camp'])
  expect((await t.as(student).home.upcoming()).map((entry) => entry.title)).toEqual(['Reef dive', 'Kelp essay', 'Camp'])

  // One course only: what belongs to no course stays.
  expect(await seen(student, { courseId: course.id, hidden: ['user'] })).toEqual(['2026-03-13 Due Kelp essay'])
  expect(await seen(student, { courseId: (await t.make.course()).id })).toEqual(['2026-03-12 Reef dive', '2026-03-14 Camp', '2026-03-15 Camp', '2026-03-16 Camp'])
  expect(await seen(await t.make.administrator())).toEqual([])
})

test('days follow the clock of the person', async () => {
  await t.make.quiz({ course_id: course.id, title: 'Late night quiz', due_at: new Date('2026-03-31T20:30:00Z') })
  const other = await t.make.student(course, { timezone: 'Asia/Karachi' })
  expect(await seen(other, { month: '2026-04' })).toEqual(['2026-04-01 Due Late night quiz'])
})

test('late work is overdue for a student until it is handed in, and never for staff', async () => {
  const quiz = await t.make.quiz({ course_id: course.id, title: 'Old quiz', due_at: new Date('2026-03-02T15:00:00Z') })
  await t.make.page({ course_id: course.id, title: 'Reading', due_at: new Date('2026-03-02T15:00:00Z') })
  const state = async (user: Row<'users'>) =>
    Object.fromEntries(Object.values((await page(user)).days).flatMap((list) => list.map(({ title, done, overdue }) => [title, [done, overdue]])))
  expect(await state(student)).toEqual({ 'Old quiz': [false, true], Reading: [false, false] })
  await t.make.quizAttempt({ activity_id: quiz.id, user_id: student.id, status: 'graded', submitted_at: new Date() })
  expect((await state(student))['Old quiz']).toEqual([true, false])
  expect((await state(await t.make.student(course)))['Old quiz']).toEqual([false, true])
  expect((await state(teacher))['Old quiz']).toEqual([false, false])
})

test('hidden kinds are remembered, unless the person does not want that', async () => {
  await t.make.calendarEvent({ title: 'Reef dive', user_id: student.id, starts_at: new Date('2026-03-12T01:00:00Z') })
  await t.make.assignment({ course_id: course.id, title: 'Kelp essay', due_at: new Date('2026-03-13T01:00:00Z') })
  expect(await seen(student, { hidden: ['course'] })).toEqual(['2026-03-12 Reef dive'])
  expect(await seen(student)).toHaveLength(2)
  await t.as(student).home.hideTypes({ hidden: ['course'] })
  expect([(await page(student)).hidden, await seen(student)]).toEqual([['course'], ['2026-03-12 Reef dive']])
  expect((await t.as(student).home.upcoming()).map((entry) => entry.title)).toEqual(['Reef dive'])
  expect(await seen(student, { hidden: [] })).toHaveLength(2)

  const chosen = { time_format: 'default', first_day: '0', max_events: 1, lookahead: 21, remember: false } as const
  await t.as(student).accounts.saveCalendarPreferences(chosen)
  expect(await seen(student)).toHaveLength(2)
  expect((await page(student)).weeks[0]?.[0]).toBe('2026-03-01')
  expect(await t.as(student).home.upcoming()).toHaveLength(1)
})

test('a student hears nothing about a course that is not published', async () => {
  await t.make.assignment({ course_id: course.id, title: 'Kelp essay', due_at: new Date('2026-03-13T01:00:00Z') })
  await t.db.updateTable('courses').set({ is_published: false }).where('id', '=', course.id).execute()
  expect(await page(student)).toMatchObject({ courses: [], days: {} })
  expect(await page(teacher)).toMatchObject({ courses: [{ title: 'Marine biology' }] })
})

test('the feed needs the secret and shows only that person', async () => {
  await t.make.calendarEvent({ title: 'Reef; dive', user_id: student.id, starts_at: new Date('2026-03-12T01:00:00Z') })
  await t.make.calendarEvent({ title: 'Private meeting', user_id: teacher.id, starts_at: new Date('2026-03-12T01:00:00Z') })
  const options = exportQuery({ events: 'all', period: 'recent', back: 30, ahead: 60 })
  const address = async (renew = false) => `${(await t.as(student).home.calendarAddress({ renew })).path}?${options}`
  const path = await address()
  expect(await address()).toBe(path)
  const guest = t.http(null)
  const feed = await guest.get(path)
  expect([feed.statusCode, feed.headers['content-type']]).toEqual([200, 'text/calendar; charset=utf-8'])
  expect(feed.body).toContain('SUMMARY:Reef\\; dive')
  expect(feed.body).toContain('DTSTART:20260312T010000Z')
  expect(feed.body).not.toContain('Private meeting')
  const status = async (url: string) => (await guest.get(url)).statusCode
  expect(await status(`/calendar/feed/${'x'.repeat(40)}.ics?${options}`)).toBe(404)
  expect(await status('/calendar/feed/short.ics')).toBe(404)
  expect(await status(path.replace('events=all', 'events=nonsense'))).toBe(400)
  expect(await status(`${path.split('?')[0]}?events=all&period=custom&back=9999&ahead=1`)).toBe(400)

  const renewed = await address(true)
  expect([await status(path), await status(renewed)]).toEqual([404, 200])
  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', student.id).execute()
  expect(await status(renewed)).toBe(404)
  // A secret cannot be guessed by trying.
  const tries = await Promise.all(Array.from({ length: 30 }, () => status(path)))
  expect(tries).toContain(429)
})

test('the calendar as a file', async () => {
  await t.make.calendarEvent({ title: 'Reef dive', user_id: student.id, starts_at: new Date('2026-03-12T01:00:00Z') })
  const file = await t.http(student).get('/calendar/export/download?events=user&period=custom&back=0&ahead=3')
  expect(file.headers['content-disposition']).toContain('calendar.ics')
  expect(file.body).toContain('SUMMARY:Reef dive')
  expect((await t.http(student).get('/calendar/export/download?events=user&period=custom&back=0&ahead=1')).body).not.toContain('Reef dive')
  expect((await t.http(null).get('/calendar/export/download?events=all&period=week')).headers.location).toMatch(/^\/login/)
})

const ics = (title: string) => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:${title}\nDTSTART:20260312T000000Z\nEND:VEVENT\nEND:VCALENDAR`
const calendar = (more: Partial<ImportForm> = {}): ImportForm => ({
  ...{ name: 'Work', from: 'url', source: 'https://calendar.example/work.ics', file: null, interval: '1440', type: 'user', course_id: null },
  ...more,
})

test('a calendar is imported, updated and removed by its owner only', async () => {
  answers.mockResolvedValueOnce(ics('First')).mockResolvedValueOnce(ics('Second'))
  const home = t.as(student).home
  await home.importCalendar(calendar())
  expect(await seen(student)).toEqual(['2026-03-12 First'])
  expect(await seen(teacher)).toEqual([])
  const listed = await home.importedCalendars()
  expect(listed).toMatchObject({ calendars: [{ name: 'Work', type: 'user', events: 1, interval_minutes: 1440, hasAddress: true }], courses: [], managesSite: false })
  // The address can hold a key.
  expect(JSON.stringify(listed)).not.toContain('calendar.example')
  const id = listed.calendars[0]?.id ?? 0

  await expect(t.as(teacher).home.updateCalendar({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(t.as(teacher).home.removeCalendar({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await home.updateCalendar({ id })
  expect(await seen(student)).toEqual(['2026-03-12 Second'])

  const upload = (content: string, name = 'my.ics') => t.http(student).upload(name, content)
  await home.importCalendar(calendar({ name: 'File', from: 'file', file: await upload(ics('From file')) }))
  const fromFile = (await home.importedCalendars()).calendars.find((one) => one.name === 'File')
  expect(fromFile).toMatchObject({ hasAddress: false, interval_minutes: 0 })
  await expect(home.updateCalendar({ id: fromFile?.id ?? 0 })).rejects.toThrow('came from a file')
  await expect(home.importCalendar(calendar({ from: 'file', file: await upload('hello') }))).rejects.toMatchObject(wrong('source'))
  await expect(home.importCalendar(calendar({ from: 'file', file: await upload(ics('x'), 'my.txt') }))).rejects.toMatchObject(wrong('file'))
  await expect(home.importCalendar(calendar({ source: 'file:///etc/passwd' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  await home.removeCalendar({ id })
  expect(await seen(student)).toEqual(['2026-03-12 From file'])
})

test('an imported calendar is updated and removed by its owner only', async () => {
  const all = await t.everybody(course)
  const { id } = await t.make.calendarSubscription({ user_id: all.student.id, url: 'https://example.com/a.ics' })
  answers.mockResolvedValue(ics('Lecture'))
  const nobody = { guest: 'login', stranger: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const
  for (const call of [(api: ReturnType<Kit['as']>) => api.home.updateCalendar({ id }), (api: ReturnType<Kit['as']>) => api.home.removeCalendar({ id })])
    await all.expectRights(call, { ...nobody, student: 'ok' })
})

test('a new event late at night starts on the day of its hour', async () => {
  await t.at('2026-03-10 23:30:00')
  const starts = async (day: string | null) => (await t.as(await t.make.user({ timezone: 'UTC' })).home.eventForm({ id: null, day })).values.starts_at
  expect([await starts(null), await starts('2026-03-20')]).toEqual(['2026-03-11T00:00', '2026-03-20T00:00'])
})

test('who may import a calendar for a course and for the site', async () => {
  answers.mockResolvedValue(ics('Lecture'))
  const all = await t.everybody(course)
  const add = (more: Partial<ImportForm>) => (api: ReturnType<Kit['as']>) => api.home.importCalendar(calendar(more))
  const ok = { assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await all.expectRights(add({ type: 'course', course_id: course.id }), { guest: 'login', stranger: 404, student: 403, otherStudent: 403, ...ok })
  await all.expectRights(add({ type: 'site' }), { guest: 'login', stranger: 403, student: 403, otherStudent: 403, ...ok, assistant: 403, teacher: 403 })
  expect(answers).toHaveBeenCalledTimes(6)
  const { courses } = await t.as(all.teacher).home.importedCalendars()
  expect(courses).toEqual([{ id: course.id, title: 'Marine biology' }])
})
