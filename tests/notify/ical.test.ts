import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Entry } from '../../server/core/calendar.ts'
import { readCalendar, writeCalendar } from '../../server/core/ical.ts'

// Events of long ago are left out.
beforeAll(() => void vi.setSystemTime('2026-03-10T08:00:00Z'))
afterAll(() => void vi.useRealTimers())

const lines = (...text: string[]) => ['BEGIN:VCALENDAR', ...text, 'END:VCALENDAR'].join('\r\n')
const event = (...text: string[]) => ['BEGIN:VEVENT', ...text, 'END:VEVENT']
const utc = (at: Date | null | undefined) => at?.toISOString().slice(0, 16)

test('a calendar file is read with folded lines, zones, repeats and broken events', () => {
  const events = readCalendar(
    lines(
      ...event('UID:a', 'SUMMARY:Reef\\, kelp', ' and sand', 'DTSTART;TZID=Europe/Paris:20260312T090000', 'DTEND;TZID=Europe/Paris:20260312T100000'),
      ...event('SUMMARY:Weekly', 'DTSTART:20260311T000000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE:20260318T000000Z'),
      ...event('SUMMARY:All day', 'DTSTART;VALUE=DATE:20260320'),
      ...event('SUMMARY:Broken', 'DTSTART:tomorrow'),
      ...event('SUMMARY:For ever', 'DTSTART:20260101T000000Z', 'RRULE:FREQ=DAILY'),
    ),
    'Australia/Sydney',
  )
  const named = (title: string) => events.filter((one) => one.title === title).map((one) => utc(one.starts_at))
  expect(events[0]).toMatchObject({ title: 'Reef, kelpand sand', starts_at: new Date('2026-03-12T08:00Z'), ends_at: new Date('2026-03-12T09:00Z') })
  expect(named('Weekly')).toEqual(['2026-03-11T00:00', '2026-03-25T00:00'])
  expect(named('All day')).toEqual(['2026-03-19T13:00'])
  expect(named('Broken')).toEqual([])
  expect(named('For ever').length).toBeLessThanOrEqual(200)
  expect(named('For ever').length).toBeGreaterThan(100)
})

test.each([
  // Monday evening in Paris is already Tuesday in Sydney, and Paris changes its clocks on 29 March.
  ['a timetable', '20260323T200000', 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4', ['03-23 20:00', '03-25 20:00', '03-30 20:00', '04-01 20:00']],
  ['starting in the middle of a week', '20260325T090000', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260410T000000Z', ['03-25 09:00', '04-06 09:00', '04-08 09:00']],
  ['weekdays only', '20260319T090000', 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=3', ['03-19 09:00', '03-20 09:00', '03-23 09:00']],
  ['days of the month', '20260315T090000', 'FREQ=MONTHLY;BYMONTHDAY=15,-1;COUNT=4', ['03-15 09:00', '03-31 09:00', '04-15 09:00', '04-30 09:00']],
  ['second Tuesday and last Friday', '20260310T090000', 'FREQ=MONTHLY;BYDAY=2TU,-1FR;COUNT=4', ['03-10 09:00', '03-27 09:00', '04-14 09:00', '04-24 09:00']],
  ['last weekday of the month', '20260331T090000', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3', ['03-31 09:00', '04-30 09:00', '05-29 09:00']],
  ['a day some months do not have', '20260331T090000', 'FREQ=MONTHLY;COUNT=2', ['03-31 09:00', '05-31 09:00']],
  ['a day that does not exist', '20260331T090000', 'FREQ=MONTHLY;BYDAY=XX', []],
  ['every year', '20250401T090000', 'FREQ=YEARLY;COUNT=2', ['04-01 09:00', '04-01 09:00']],
])('a repeat rule falls on the days it names: %s', (_, start, rule, expected) => {
  const events = readCalendar(lines(...event('SUMMARY:Class', `DTSTART;TZID=Europe/Paris:${start}`, `RRULE:${rule}`)), 'Australia/Sydney')
  const inParis = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO('Europe/Paris').toPlainDateTime().toString().slice(5, 16).replace('T', ' ')
  expect(events.map((one) => inParis(one.starts_at))).toEqual(expected)
})

const entry = (given: Partial<Entry>, more: Partial<NonNullable<Entry['event']>> = {}): Entry => ({
  ...{
    key: 'event-1',
    type: 'user',
    title: 'Swim',
    label: null,
    icon: 'user',
    course: null,
    at: new Date('2026-03-12T01:00Z'),
    ends: null,
    url: null,
    done: false,
    overdue: false,
  },
  event: { id: 1, description: null, location: null, repeats: false, imported: false, canChange: true, ...more },
  ...given,
})

test('what we export can be imported again', () => {
  const title = 'Größe, '.repeat(20)
  const text = writeCalendar([entry({ title, ends: new Date('2026-03-12T02:00Z') }, { description: 'One\nTwo; \\three', location: 'Room 1' })], 'Noodle')
  expect(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true)
  expect(readCalendar(text, 'UTC')).toMatchObject([
    { title: title.trim(), description: 'One\nTwo; \\three', location: 'Room 1', starts_at: new Date('2026-03-12T01:00Z'), ends_at: new Date('2026-03-12T02:00Z') },
  ])
})

test('signs with a meaning are written as text', () => {
  const text = writeCalendar([entry({ title: 'Reef; dive,\nnow\r\nEND:VEVENT' })], 'Noodle')
  expect(text).toContain('SUMMARY:Reef\\; dive\\,\\nnow\\nEND:VEVENT\r\n')
  expect(text).toContain('DTSTART:20260312T010000Z')
})

test('an event that never ends does not stop the import', () => {
  const lasting = (title: string, length: string) => event(`SUMMARY:${title}`, 'DTSTART:20270101T100000Z', `DURATION:${length}`)
  expect(readCalendar(lines(...lasting('Forever', 'P999999999D'), ...lasting('Lab', 'PT1H')), 'UTC').map((one) => one.title)).toEqual(['Lab'])
})

test('a file that is no calendar is refused, and a rule cannot keep the server busy', () => {
  expect(() => readCalendar('hello', 'UTC')).toThrow(expect.objectContaining({ cause: expect.objectContaining({ fields: { source: expect.any(String) } }) }))
  const from = performance.now()
  const endless = Array.from({ length: 1000 }, () => event('SUMMARY:Never', 'DTSTART:19700101T000000Z', 'RRULE:FREQ=YEARLY;INTERVAL=1000;BYMONTH=2;BYMONTHDAY=30')).flat()
  readCalendar(lines(...endless), 'Europe/Paris')
  expect(performance.now() - from).toBeLessThan(5000)
})
