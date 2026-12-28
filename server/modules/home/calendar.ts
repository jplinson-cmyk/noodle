import { type EventForm, type EventKind, eventKinds } from '../../../shared/home.ts'
import { forInput } from '../../../shared/time.ts'
import { changeEvent, createEvent, deleteEvent, type Entry, type EventType, type EventValues, entries, eventTypes, findEvent } from '../../core/calendar.ts'
import type { PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { enrolmentsOf, findCourse } from '../../rights/facts.ts'
import { allow, managesSite, onlyAllowed, calendarEvent as rights } from '../../rights/index.ts'
import { calendarPreferences } from '../accounts/profile.ts'
import { myCourses } from './courses.ts'
import { type Day, dayOf, endOf, isAfter, readDay, startOf, startOfWeek, weeksOf } from './days.ts'

/* Reading */

/** What the address of the page says. Anything that makes no sense falls back to this month, or to today. */
export type Asked = { view: string; month: string; day: string; courseId: number | null; hidden: EventType[] | null }

/** The kinds of event this person switched off, if the site may remember that. */
async function hiddenTypes(ctx: PersonContext): Promise<EventType[]> {
  const { remember } = await calendarPreferences(ctx, ctx.user.id)
  const stored = remember ? await preferences.get<unknown>(ctx, ctx.user.id, 'calendar.hidden_types', []) : []
  return Array.isArray(stored) ? eventTypes.filter((type) => stored.includes(type)) : []
}

export async function hideTypes(ctx: PersonContext, hidden: EventType[]): Promise<void> {
  if ((await calendarPreferences(ctx, ctx.user.id)).remember) await preferences.set(ctx, ctx.user.id, 'calendar.hidden_types', hidden)
}

export async function readCalendarPage(ctx: PersonContext, asked: Asked) {
  const [zone, chosen, courses, hidden] = await Promise.all([time.zoneOf(ctx), calendarPreferences(ctx, ctx.user.id), myCourses(ctx), asked.hidden ?? hiddenTypes(ctx)])
  const today = dayOf(new Date(), zone)
  // Monday, unless the person chose another day.
  const firstDay = chosen.first_day === 'default' ? 1 : Number(chosen.first_day)
  const same = { today: today.toString(), hidden, lookahead: chosen.lookahead, courses: courses.map(({ id, title }) => ({ id, title })) }

  const between = async (from: Day, to: Day) => byDay(await entries(ctx, startOf(from, zone), endOf(to, zone), asked.courseId, hidden), from, to, zone)
  const shown = async (view: 'month' | 'week' | 'day', current: Day, from: Day, to: Day, before: Day, after: Day) => ({
    ...same,
    view,
    current: current.toString(),
    before: before.toString(),
    after: after.toString(),
    weeks: view === 'day' ? [] : weeksOf(from, to),
    days: await between(from, to),
  })

  if (asked.view === 'day') {
    const day = readDay(asked.day) ?? today
    return shown('day', day, day, day, day.subtract({ days: 1 }), day.add({ days: 1 }))
  }
  if (asked.view === 'week') {
    const first = startOfWeek(readDay(asked.day) ?? today, firstDay)
    return shown('week', first, first, first.add({ days: 6 }), first.subtract({ days: 7 }), first.add({ days: 7 }))
  }
  if (asked.view === 'upcoming') {
    const days = Object.groupBy(await upcoming(ctx, asked.courseId, hidden), ({ at }) => dayOf(at, zone).toString()) as Record<string, Entry[]>
    return { ...same, view: 'upcoming' as const, current: today.toString(), before: '', after: '', weeks: [], days }
  }
  const month = (readDay(`${asked.month}-01`) ?? today).with({ day: 1 })
  const first = startOfWeek(month, firstDay)
  const last = startOfWeek(month.add({ months: 1 }).subtract({ days: 1 }), firstDay).add({ days: 6 })
  return shown('month', month, first, last, month.subtract({ months: 1 }), month.add({ months: 1 }))
}

/** An event that lasts several days stands on each of them. */
export function byDay(list: Entry[], first: Day, last: Day, zone: string): Record<string, Entry[]> {
  const days: Record<string, Entry[]> = {}
  const later = (a: Day, b: Day) => (isAfter(a, b) ? a : b)
  for (const entry of list) {
    const begins = dayOf(entry.at, zone)
    // One that ends at midnight does not touch the day that begins then.
    const ends = entry.ends ? later(dayOf(new Date(entry.ends.getTime() - 1), zone), begins) : begins
    for (let day = later(begins, first); !isAfter(day, ends) && !isAfter(day, last); day = day.add({ days: 1 })) {
      const key = day.toString()
      days[key] ??= []
      days[key].push(entry)
    }
  }
  return days
}

/** What comes next and still matters, as much of it as the person asked for. */
export async function upcoming(ctx: PersonContext, courseId: number | null = null, hidden?: EventType[]): Promise<Entry[]> {
  const { lookahead, max_events } = await calendarPreferences(ctx, ctx.user.id)
  const now = Date.now()
  const all = await entries(ctx, new Date(now), new Date(now + lookahead * 24 * 3600 * 1000), courseId, hidden ?? (await hiddenTypes(ctx)))
  return all.filter((entry) => !entry.done).slice(0, max_events)
}

/* The form of an event */

/** The courses to whose calendar this person may add something. shortcut: site staff get every course in one list; add a search box when there are hundreds. */
export async function staffCourses(ctx: PersonContext): Promise<{ id: number; title: string }[]> {
  let query = ctx.db.selectFrom('courses').select(['id', 'title']).where('deleted_at', 'is', null).orderBy('title').orderBy('id')
  if (!managesSite(ctx.user)) {
    const own = (await enrolmentsOf(ctx, ctx.user.id)).filter((enrolment) => enrolment.role !== 'student')
    query = query.where('id', '=', oneOf(own.map((enrolment) => enrolment.course_id)))
  }
  return onlyAllowed(await query.execute(), async ({ id }) => rights.create(ctx, 'course', await findCourse(ctx, id)))
}

async function staffGroups(ctx: PersonContext, courses: { id: number; title: string }[]): Promise<{ id: number; title: string }[]> {
  const titles = new Map(courses.map((course) => [course.id, course.title]))
  const groups = await ctx.db
    .selectFrom('groups')
    .select(['id', 'course_id', 'name'])
    .where('course_id', '=', oneOf([...titles.keys()]))
    .execute()
  const own = await onlyAllowed(groups, async (group) => rights.create(ctx, 'group', await findCourse(ctx, group.course_id), group))
  return own.map((group) => ({ id: group.id, title: `${titles.get(group.course_id)}: ${group.name}` })).sort((a, b) => a.title.localeCompare(b.title))
}

/** For a new event on this day, or for one that is there. */
export async function readEventForm(ctx: PersonContext, eventId: number | null, day: string | null) {
  const zone = await time.zoneOf(ctx)
  const local = (at: Date) => forInput(at, zone)

  if (eventId !== null) {
    const event = await findEvent(ctx, eventId)
    allow(await rights.update(ctx, event))
    const course = event.course_id === null ? undefined : await ctx.db.selectFrom('courses').select('title').where('id', '=', event.course_id).executeTakeFirst()
    const group = event.group_id === null ? undefined : await ctx.db.selectFrom('groups').select('name').where('id', '=', event.group_id).executeTakeFirst()
    const values: EventForm = {
      title: event.title,
      starts_at: local(event.starts_at),
      type: event.type as EventKind,
      course_id: event.course_id,
      group_id: event.group_id,
      description: event.description ?? '',
      location: event.location ?? '',
      duration: event.ends_at ? 'until' : 'none',
      ends_at: local(event.ends_at ?? event.starts_at),
      minutes: 60,
      repeat: false,
      weeks: 2,
      whole_series: false,
    }
    const kind = [eventKinds[values.type], course?.title, group?.name].filter(Boolean).join(': ')
    return { values, repeats: event.series !== null, kind, types: {}, courses: [], groups: [] }
  }

  const courses = await staffCourses(ctx)
  const groups = await staffGroups(ctx, courses)
  // The next full hour.
  const soon = local(new Date(Date.now() + 3600 * 1000))
  const starts_at = `${(day && readDay(day)?.toString()) || local(new Date()).slice(0, 10)}T${soon.slice(11, 13)}:00`
  const values: EventForm = {
    title: '',
    starts_at,
    type: 'user',
    course_id: null,
    group_id: null,
    description: '',
    location: '',
    duration: 'none',
    ends_at: starts_at,
    minutes: 60,
    repeat: false,
    weeks: 2,
    whole_series: false,
  }
  const { user, group, course, site } = eventKinds
  const types: Partial<Record<EventKind, string>> = { user, ...(groups.length && { group }), ...(courses.length && { course }), ...(managesSite(ctx.user) && { site }) }
  return { values, repeats: false, kind: '', types, courses, groups }
}

export async function saveEvent(ctx: PersonContext, eventId: number | null, form: EventForm): Promise<void> {
  const event = eventId === null ? null : await findEvent(ctx, eventId)
  if (event) allow(await rights.update(ctx, event))

  // The kind of an event is fixed once it exists, so nobody turns a private note into a course event by accident.
  const { type, group_id } = event ?? form
  const group = type === 'group' ? await ctx.db.selectFrom('groups').select(['id', 'course_id']).where('id', '=', group_id).executeTakeFirst() : undefined
  const courseId = type === 'course' ? (event ?? form).course_id : (group?.course_id ?? null)
  if (!event) allow(await rights.create(ctx, type, courseId === null ? null : await findCourse(ctx, courseId), group))

  const starts_at = await time.toUtc(ctx, form.starts_at, 'starts_at')
  const ends_at =
    form.duration === 'until'
      ? await time.toUtc(ctx, form.ends_at ?? '', 'ends_at')
      : form.duration === 'minutes'
        ? new Date(starts_at.getTime() + (form.minutes ?? 0) * 60_000)
        : null
  // Where the clocks go back, a later time can be an earlier moment.
  if (ends_at && ends_at <= starts_at) fieldErrors({ ends_at: 'The event must end after it starts.' })

  const values: EventValues = {
    type,
    course_id: courseId,
    group_id: group?.id ?? null,
    title: form.title,
    description: form.description.trim() || null,
    location: form.location || null,
    starts_at,
    ends_at,
  }
  if (event) await changeEvent(ctx, event, values, form.whole_series)
  else await createEvent(ctx, values, form.repeat ? (form.weeks ?? 1) : 1)
}

export async function removeEvent(ctx: PersonContext, eventId: number, wholeSeries: boolean): Promise<void> {
  const event = await findEvent(ctx, eventId)
  allow(await rights.delete(ctx, event))
  await deleteEvent(ctx, event, wholeSeries)
}
