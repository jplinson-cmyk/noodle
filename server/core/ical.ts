import { isTimeZone } from '../../shared/time.ts'
import { config } from '../config.ts'
import type { Entry } from './calendar.ts'
import { fieldErrors } from './errors.ts'
import { clean } from './text.ts'

/** Writes and reads iCalendar (.ics) text. */

const maxEvents = 1000
const maxRepeats = 200
/** Days looked at for one file, at most about two seconds. A calendar with 1000 events stays below it. */
const maxWork = 60_000

export type ImportedEvent = { uid: string | null; title: string; description: string | null; location: string | null; starts_at: Date; ends_at: Date | null }

export function writeCalendar(entries: Entry[], siteName: string): string {
  const time = (at: Date) => `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`
  const now = time(new Date())
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${escaped(siteName)}//Calendar//EN`, 'METHOD:PUBLISH']

  for (const { key, at, ends, label, title, event, course, url } of entries) {
    lines.push('BEGIN:VEVENT', `UID:${key}@${config.url.hostname}`, `DTSTAMP:${now}`, `DTSTART:${time(at)}`)
    if (ends) lines.push(`DTEND:${time(ends)}`)
    lines.push(`SUMMARY:${escaped(label ? `${label}: ${title}` : title)}`)
    if (event?.description) lines.push(`DESCRIPTION:${escaped(event.description)}`)
    if (event?.location) lines.push(`LOCATION:${escaped(event.location)}`)
    if (course) lines.push(`CATEGORIES:${escaped(course.title)}`)
    if (url) lines.push(`URL:${new URL(url, config.url)}`)
    lines.push('END:VEVENT')
  }

  return `${[...lines, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`
}

type Property = { parameters: string; value: string }
type Raw = { properties: Map<string, Property>; except: Property[] }
/** Counts the days looked at in the whole file. */
type Work = { done: number }

/**
 * A 422 for the field "source" when the text is not a calendar. `zone` is for times without a zone of their own.
 * shortcut: BYDAY, BYMONTHDAY and BYSETPOS are followed; BYMONTH, BYWEEKNO, BYYEARDAY and RDATE are not, so a yearly
 * rule stays in the month of its first event. Add them when somebody imports a calendar that uses them.
 */
export function readCalendar(source: string, zone: string): ImportedEvent[] {
  const text = clean(source)
  if (!text.includes('BEGIN:VCALENDAR')) fieldErrors({ source: 'This is not a calendar file.' })

  const events: ImportedEvent[] = []
  const work: Work = { done: 0 }
  let event: Raw | null = null

  // A line that starts with a space continues the one before.
  for (const line of text.replace(/(\r\n|\n|\r)[ \t]/g, '').split(/\r\n|\n|\r/)) {
    if (line === 'BEGIN:VEVENT') {
      event = { properties: new Map(), except: [] }
    } else if (line === 'END:VEVENT' && event) {
      events.push(...occurrences(event, zone, work))
      event = null
    } else if (event) {
      const [, name, parameters = '', value = ''] = /^([A-Z-]+)((?:;[^:;"]+(?:"[^"]*")?)*):(.*)$/s.exec(line) ?? []
      if (name === 'EXDATE') event.except.push({ parameters, value })
      else if (name && !event.properties.has(name)) event.properties.set(name, { parameters, value })
    }
    if (events.length > maxEvents || work.done > maxWork) fieldErrors({ source: `This calendar has more than ${maxEvents} events.` })
  }

  return events
}

function occurrences({ properties, except }: Raw, zone: string, work: Work): ImportedEvent[] {
  // Reading an event takes about as long as twenty days, and a skipped date as long as two.
  work.done += 20 + 2 * except.reduce((sum, date) => sum + date.value.split(',').length, 0)
  if (work.done > maxWork) return [] // readCalendar() refuses the file

  const from = properties.get('DTSTART')
  const start = from ? moment(from, zone) : null
  if (!from || !start) return []
  const { year } = start.toZonedDateTimeISO('UTC')
  if (year < 1970 || year > 2100) return []

  const end = endOf(properties, start, zone)
  const length = end === null ? 0 : end.epochMilliseconds - start.epochMilliseconds
  if (end && end.toZonedDateTimeISO('UTC').year > 9999) return []

  const skipped = new Set(except.flatMap(({ parameters, value }) => value.split(',').map((one) => moment({ parameters, value: one }, zone)?.epochMilliseconds)))
  const words = (name: string, most: number) => cut(plainText(properties.get(name)?.value ?? ''), most) || null
  const uid = properties.get('UID')?.value
  // Once for all repeats: a description may be as long as the file.
  const facts = {
    uid: uid ? cut(uid, 250) : null,
    title: words('SUMMARY', 200) ?? 'Untitled event',
    description: words('DESCRIPTION', 5000),
    location: words('LOCATION', 200),
  }

  return repeats(start, properties.get('RRULE')?.value ?? '', zoneOf(from, zone), work)
    .filter((at) => !skipped.has(at))
    .map((at) => ({ ...facts, starts_at: new Date(at), ends_at: length > 0 ? new Date(at + length) : null }))
}

function endOf(properties: Raw['properties'], start: Temporal.Instant, zone: string): Temporal.Instant | null {
  const end = properties.get('DTEND')
  if (end) return moment(end, zone)
  const length = tried(() => Temporal.Duration.from(properties.get('DURATION')?.value ?? ''))
  // Past the last day there is: occurrences() leaves the event out.
  return length && (tried(() => start.toZonedDateTimeISO('UTC').add(length).toInstant()) ?? Temporal.Instant.fromEpochMilliseconds(8.64e15))
}

const units: Record<string, 'day' | 'week' | 'month' | 'year'> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }

/** In milliseconds, up to a year ahead. */
function repeats(start: Temporal.Instant, text: string, zone: string, work: Work): number[] {
  // A real rule is far shorter. The lists in it are read again for every day.
  const rule = Object.fromEntries(
    text
      .slice(0, 500)
      .split(';')
      .map((part) => part.split('=')),
  ) as Record<string, string | undefined>
  const unit = units[rule.FREQ ?? '']
  if (!unit) return [start.epochMilliseconds]

  const step = Math.min(100_000, Math.max(1, Number.parseInt(rule.INTERVAL ?? '', 10) || 1))
  const count = rule.COUNT === undefined ? null : Math.min(Number.parseInt(rule.COUNT, 10) || 0, maxRepeats * 50)
  const now = Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO('UTC')
  const oldest = now.subtract({ years: 1 }).epochMilliseconds
  const until = rule.UNTIL ? moment({ parameters: '', value: rule.UNTIL }, zone) : null
  const last = Math.min(until?.epochMilliseconds ?? Number.POSITIVE_INFINITY, now.add({ years: 1 }).epochMilliseconds)

  // On the event's own clock, so nine o'clock stays nine o'clock when the clocks change, and Monday stays Monday.
  const local = start.toZonedDateTimeISO(zone)
  const day = local.toPlainDate()
  const first = unit === 'day' ? day : unit === 'week' ? day.subtract({ days: day.dayOfWeek - 1 }) : day.with({ day: 1 })
  const at = (date: Temporal.PlainDate) => date.toZonedDateTime({ timeZone: zone, plainTime: local.toPlainTime() }).epochMilliseconds

  // Dates of more than a year ago are not kept, so begin there, unless they have to be counted.
  const skip = count === null ? Math.floor(first.until(now.subtract({ years: 1, days: 2 }).toPlainDate(), { largestUnit: unit })[`${unit}s`] / step) : 0
  const dates: number[] = []
  let seen = 0

  for (let number = Math.max(0, skip); work.done <= maxWork; number++) {
    const from = first.add({ [`${unit}s`]: number * step })
    if (from.toZonedDateTime(zone).epochMilliseconds > last) break

    for (const date of days(from, unit, rule, day, work)) {
      const moment = at(date)
      if (moment < start.epochMilliseconds) continue
      if (moment > last || seen === count || dates.length >= maxRepeats) return dates
      seen++
      if (moment > oldest) dates.push(moment)
    }
  }

  return dates
}

const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

/** The days of one day, week or month that a repeat rule names. Without names: the same day as the first event. */
function days(from: Temporal.PlainDate, unit: string, rule: Record<string, string | undefined>, first: Temporal.PlainDate, work: Work): Temporal.PlainDate[] {
  const list = (key: string) => (rule[key] ?? '').split(',').filter((one) => one !== '')
  const names = list('BYDAY')
  const dates = list('BYMONTHDAY').map(Number)
  const places = list('BYSETPOS').map(Number)
  const length = unit === 'day' ? 1 : unit === 'week' ? 7 : from.daysInMonth
  work.done += length + 1

  const found = Array.from({ length }, (_, number) => from.add({ days: number })).filter((date) => {
    if (names.length === 0 && dates.length === 0) return unit === 'day' || (unit === 'week' ? date.dayOfWeek === first.dayOfWeek : date.day === first.day)
    // MO is every Monday, 2MO the second and -1MO the last one of the month.
    const name = weekdays[date.dayOfWeek - 1] as string
    const place = Math.ceil(date.day / 7)
    const own = [name, `${place}${name}`, `+${place}${name}`, `-${Math.ceil((date.daysInMonth - date.day + 1) / 7)}${name}`]
    return (names.length === 0 || own.some((one) => names.includes(one))) && (dates.length === 0 || dates.includes(date.day) || dates.includes(date.day - date.daysInMonth - 1))
  })

  return places.length === 0 ? found : found.filter((_, index) => places.includes(index + 1) || places.includes(index - found.length))
}

const tried = <Value>(read: () => Value): Value | null => {
  try {
    return read()
  } catch {
    return null // One broken event must not lose the others.
  }
}

function moment(property: Property, zone: string): Temporal.Instant | null {
  const [, date, time = 'T000000'] = /^(\d{8})(?:(T\d{6})Z?)?$/.exec(property.value.trim()) ?? []
  if (!date) return null
  return tried(() =>
    Temporal.PlainDateTime.from(date + time)
      .toZonedDateTime(zoneOf(property, zone))
      .toInstant(),
  )
}

function zoneOf({ parameters, value }: Property, otherwise: string): string {
  if (value.trim().endsWith('Z')) return 'UTC'
  const [, named] = /;TZID="?([^";:]+)/.exec(parameters) ?? []
  return named && isTimeZone(named) ? named : otherwise
}

/** Letters outside the basic ones take two places in a text here, and one in the database. */
const cut = (text: string, most: number): string => (text.length <= most ? text : [...text.slice(0, 2 * most)].slice(0, most).join(''))

const escaped = (text: string): string =>
  text
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\r?\n/g, '\\n')
    .replaceAll('\r', '')

const plainText = (text: string): string => text.replace(/\\(.)/g, (_, sign: string) => (sign.toLowerCase() === 'n' ? '\n' : sign)).trim()

/** Lines are at most 75 bytes; the rest goes on lines that start with a space. */
function fold(line: string): string {
  const parts: string[] = []
  let part = ''
  let bytes = 0
  for (const sign of line) {
    const size = Buffer.byteLength(sign)
    if (bytes + size > 73) {
      parts.push(part)
      part = ''
      bytes = 0
    }
    part += sign
    bytes += size
  }
  return [...parts, part].join('\r\n ')
}
