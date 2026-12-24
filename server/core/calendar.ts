import { randomBytes, randomUUID } from 'node:crypto'
import { type Insertable, type Selectable, type SqlBool, sql } from 'kysely'
import type { DB } from '../db/types.ts'
import { isYes } from '../rights/answer.ts'
import * as may from '../rights/calendar-event.ts'
import { enrolmentsOf, findCourse, groupsOf, isPast, me } from '../rights/facts.ts'
import { type Activity, activityTypeOf } from './activities.ts'
import { hiddenIds } from './availability.ts'
import { tracksCompletion } from './completion.ts'
import { type Context, inTransaction } from './context.ts'
import { found } from './errors.ts'
import { fetchOutside } from './fetch-outside.ts'
import { type ImportedEvent, readCalendar, writeCalendar } from './ical.ts'
import { defineJob } from './jobs.ts'
import { limit } from './limits.ts'
import { ownDates } from './own-dates.ts'
import { type User, userColumns } from './session.ts'
import { settings } from './settings.ts'
import { oneOf, visibleToStudents } from './standing.ts'
import { time } from './time.ts'

export type CalendarEvent = Selectable<DB['calendar_events']>
export type CalendarSubscription = Selectable<DB['calendar_subscriptions']>

/** Kinds that can be switched off. A group event also holds the course of its group. */
export const eventTypes = ['site', 'course', 'group', 'user'] as const
export type EventType = (typeof eventTypes)[number]

type EntryCourse = { id: number; title: string; code: string }

/** One line of a calendar. at and ends are UTC. */
export type Entry = {
  key: string
  type: EventType
  title: string
  label: string | null
  /** Name of a Heroicon. */
  icon: string
  course: EntryCourse | null
  at: Date
  ends: Date | null
  url: string | null
  done: boolean
  overdue: boolean
  event: { id: number; description: string | null; location: string | null; repeats: boolean; imported: boolean; canChange: boolean } | null
}

/* Reading */

/** Everything the reader's calendar shows between two moments, in order: dates of activities and events people added. */
export async function entries(ctx: Context, from: Date, to: Date, courseId?: number | null, hidden: readonly EventType[] = []): Promise<Entry[]> {
  const all = [...(await events(ctx, from, to, hidden)), ...(hidden.includes('course') ? [] : await activityDates(ctx, from, to))]
  return all.filter((entry) => !courseId || entry.course === null || entry.course.id === courseId).sort((a, b) => a.at.getTime() - b.at.getTime() || (a.key < b.key ? -1 : 1))
}

const eventIcons: Record<EventType, string> = { site: 'globe-alt', course: 'academic-cap', group: 'user-group', user: 'user' }

async function events(ctx: Context, from: Date, to: Date, hidden: readonly EventType[]): Promise<Entry[]> {
  const rows = await ctx.db
    .selectFrom('calendar_events')
    .leftJoin('courses', 'courses.id', 'calendar_events.course_id')
    .leftJoin('groups', 'groups.id', 'calendar_events.group_id')
    .selectAll('calendar_events')
    .select(['courses.title as course_title', 'courses.code as course_code', 'groups.name as group_name'])
    .where(await visibleEvents(ctx))
    .where(sql<SqlBool>`calendar_events.type <> all(${hidden}::text[])`)
    .where('calendar_events.starts_at', '<=', to)
    .where((eb) => eb.or([eb('calendar_events.starts_at', '>=', from), eb('calendar_events.ends_at', '>', from)]))
    .execute()

  return Promise.all(
    rows.map(async (row): Promise<Entry> => {
      const type = row.type as EventType
      return {
        key: `event-${row.id}`,
        type,
        title: row.title,
        label: row.group_name,
        icon: eventIcons[type],
        course: row.course_id === null ? null : { id: row.course_id, title: row.course_title ?? '', code: row.course_code ?? '' },
        at: row.starts_at,
        ends: row.ends_at,
        url: null,
        done: false,
        overdue: false,
        event: {
          id: row.id,
          description: row.description,
          location: row.location,
          repeats: row.series !== null,
          imported: row.subscription_id !== null,
          canChange: row.subscription_id === null && (await mayAdd(ctx, type, row.course_id, row.group_id)),
        },
      }
    }),
  )
}

/** Asks nothing that was not read before for this request, so it is safe for every row. */
async function mayAdd(ctx: Context, type: string, courseId: number | null, groupId: number | null = null): Promise<boolean> {
  const course = courseId === null ? null : await findCourse(ctx, courseId)
  return isYes(await may.create(ctx, type, course, groupId === null || courseId === null ? null : { id: groupId, course_id: courseId }))
}

/**
 * For .where() on 'calendar_events': own events, site events, and events of the courses the reader is in. Students wait
 * until a course is published. Group events are for the members, teachers, and assistants whose course does not keep
 * groups apart.
 */
async function visibleEvents(ctx: Context) {
  const mine = await enrolmentsOf(ctx, me(ctx))
  const as = (...roles: string[]) => oneOf(mine.filter((enrolment) => roles.includes(enrolment.role)).map((enrolment) => enrolment.course_id))
  const groups = oneOf((await groupsOf(ctx, me(ctx))).map((group) => group.id))

  return sql<SqlBool>`(calendar_events.type = 'site'
    or (calendar_events.type = 'user' and calendar_events.user_id = ${me(ctx)})
    or (calendar_events.type in ('course', 'group')
      and courses.deleted_at is null
      and (courses.id = ${as('teacher', 'assistant')} or (courses.id = ${as('student')} and courses.is_published))
      and (calendar_events.type = 'course' or calendar_events.group_id = ${groups} or courses.id = ${as('teacher')}
        or (courses.id = ${as('assistant')} and courses.group_mode <> 'separate'))))`
}

/** 404 when it is not there. Then ask rights/calendar-event.ts. */
export const findEvent = async (ctx: Context, id: number): Promise<CalendarEvent> =>
  found(await ctx.db.selectFrom('calendar_events').selectAll().where('id', '=', id).executeTakeFirst())

/** A due date for the Dashboard and the calendar. overdue is only ever true for a student who still has something to do. */
export type Deadline = { activity: Activity; course: EntryCourse; due_at: Date; done: boolean; overdue: boolean; learner: boolean }

/** The due dates of the reader between two moments, in order: only visible activities, in published courses they are enrolled in. */
export async function deadlines(ctx: Context, from: Date, to: Date): Promise<Deadline[]> {
  return deadlinesOf(ctx, await datedActivities(ctx, from, to), from, to)
}

type Dated = { activity: Activity; course: EntryCourse & { completion_enabled: boolean }; learner: boolean }

/** Activities in the reader's courses with a date in this time, or with dates of their own. A learner gets their own dates on them. */
async function datedActivities(ctx: Context, from: Date, to: Date): Promise<Dated[]> {
  const user = me(ctx)
  const roles = new Map((await enrolmentsOf(ctx, user)).map((enrolment) => [enrolment.course_id, enrolment.role]))
  const courseIds = [...roles.keys()]
  if (courseIds.length === 0) return []

  const groups = oneOf((await groupsOf(ctx, user)).map((group) => group.id))
  const inside = (column: string) => sql`${sql.ref(column)} between ${from} and ${to}`
  const mine = (table: string) => sql`(${sql.ref(`${table}.user_id`)} = ${user} or ${sql.ref(`${table}.group_id`)} = ${groups})`
  const rows = await ctx.db
    .selectFrom('activities')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .selectAll('activities')
    .select(['courses.title as course_title', 'courses.code', 'courses.completion_enabled'])
    .where('activities.course_id', '=', oneOf(courseIds))
    .where(visibleToStudents())
    .where(sql<SqlBool>`activities.id <> all(${await hiddenIds(ctx, user)}::bigint[])`)
    .where(
      sql<SqlBool>`(${inside('activities.opens_at')} or ${inside('activities.due_at')} or ${inside('activities.closes_at')}
        or exists (select from assignment_overrides where assignment_overrides.activity_id = activities.id and ${mine('assignment_overrides')})
        or exists (select from quiz_overrides where quiz_overrides.activity_id = activities.id and ${mine('quiz_overrides')})
        or exists (select from submissions where submissions.activity_id = activities.id and ${mine('submissions')} and ${inside('submissions.extended_until')}))`,
    )
    .execute()
  const datesOf = await ownDates(ctx, { activityIds: rows.map((row) => row.id) }, [user])

  return rows.map(({ course_title, code, completion_enabled, ...activity }) => {
    const learner = roles.get(activity.course_id) === 'student'
    const { opens_at, due_at, closes_at, extended_until } = learner ? datesOf(activity, user) : { ...activity, extended_until: null }
    return {
      activity: { ...activity, opens_at, due_at: extended_until ?? due_at, closes_at },
      course: { id: activity.course_id, title: course_title, code, completion_enabled },
      learner,
    }
  })
}

const between = (at: Date | null, from: Date, to: Date): at is Date => at !== null && at >= from && at <= to

async function deadlinesOf(ctx: Context, all: Dated[], from: Date, to: Date): Promise<Deadline[]> {
  const due = all.flatMap((one) => (between(one.activity.due_at, from, to) ? [{ ...one, due_at: one.activity.due_at }] : []))
  if (due.length === 0) return []
  const user = me(ctx)
  const ids = oneOf(due.filter((one) => one.learner).map((one) => one.activity.id))
  const groups = oneOf((await groupsOf(ctx, user)).map((group) => group.id))

  const { rows } = await sql<{ activity_id: number; done: boolean }>`
    select distinct on (activity_id) activity_id, status <> 'draft' as done from submissions
    where activity_id = ${ids} and ((user_id = ${user} and group_id is null) or group_id = ${groups})
    order by activity_id, number desc, id desc`.execute(ctx.db)
  const work = new Map(rows.map((row) => [row.activity_id, row.done]))
  const finished = await sql<{ activity_id: number }>`
    select activity_id from quiz_attempts where activity_id = ${ids} and user_id = ${user} and submitted_at is not null
    union select activity_id from activity_completions where activity_id = ${ids} and user_id = ${user}`.execute(ctx.db)
  const completed = new Set(finished.rows.map((row) => row.activity_id))

  const answers = due.map(async ({ activity, course, learner, due_at }): Promise<Deadline> => {
    // Work sent back for another try is a new draft, so it is due again.
    const done = learner && (work.get(activity.id) ?? (completed.has(activity.id) || (await handedIn(ctx, activity))))
    // A page with no completion rule never counts as done, so calling it overdue would be wrong for ever.
    const canBeDone = activityTypeOf(activity).graded || (activity.completion_rule !== 'none' && (await tracksCompletion(ctx, course)))
    const { id, title, code } = course
    return { activity, course: { id, title, code }, due_at, done, overdue: learner && !done && canBeDone && isPast(due_at), learner }
  })
  return (await Promise.all(answers)).sort((a, b) => a.due_at.getTime() - b.due_at.getTime() || a.activity.id - b.activity.id)
}

/**
 * For types that keep work in their own tables, such as a choice or a workshop.
 * shortcut: one or two queries for each unfinished one with a date; let types answer for many activities at once when a course has dozens.
 */
async function handedIn(ctx: Context, activity: Activity): Promise<boolean> {
  const type = activityTypeOf(activity)
  return activity.type !== 'assignment' && activity.type !== 'quiz' && type.completionRules.includes('submitted') && (await type.submitters(ctx, activity)).includes(me(ctx))
}

async function activityDates(ctx: Context, from: Date, to: Date): Promise<Entry[]> {
  const all = await datedActivities(ctx, from, to)
  const entry = (kind: string, label: string, { activity, course: { id, title, code } }: Pick<Dated, 'activity'> & { course: EntryCourse }, at: Date): Entry => ({
    key: `${kind}-${activity.id}`,
    type: 'course',
    title: activity.title,
    label,
    icon: activityTypeOf(activity).icon,
    course: { id, title, code },
    at,
    ends: null,
    url: `/activities/${activity.id}`,
    done: false,
    overdue: false,
    event: null,
  })

  const due = (await deadlinesOf(ctx, all, from, to)).map((one) => ({ ...entry('due', 'Due', one, one.due_at), done: one.done, overdue: one.overdue }))
  const others = all.flatMap((one) => {
    const { opens_at, due_at, closes_at } = one.activity
    return [
      ...(between(opens_at, from, to) ? [entry('opens', 'Opens', one, opens_at)] : []),
      ...(between(closes_at, from, to) && closes_at.getTime() !== due_at?.getTime() ? [entry('closes', 'Closes', one, closes_at)] : []),
    ]
  })
  return [...due, ...others]
}

/* Events people add. Callers ask rights/calendar-event.ts first. */

export type EventValues = Pick<CalendarEvent, 'type' | 'course_id' | 'group_id' | 'title' | 'description' | 'location' | 'starts_at' | 'ends_at'>

/** With more than one week: a series, every week at the same time on the reader's own clock. */
export async function createEvent(ctx: Context, values: EventValues, weeks = 1): Promise<void> {
  const zone = await time.zoneOf(ctx)
  const now = new Date()
  const same = { user_id: me(ctx), series: weeks > 1 ? randomUUID() : null, created_at: now, updated_at: now }
  const rows = Array.from({ length: weeks }, (_, week) => ({ ...values, ...same, ...shifted(values, week * 7, zone) }))
  await ctx.db.insertInto('calendar_events').values(rows).execute()
}

/** For a whole series, the others keep their day but take the new time, length and text. */
export async function changeEvent(ctx: Context, event: CalendarEvent, values: EventValues, wholeSeries: boolean): Promise<void> {
  const zone = await time.zoneOf(ctx)
  const day = (at: Date) => zoned(at, zone).toPlainDate()
  await inTransaction(ctx, async (ctx) => {
    const others = wholeSeries && event.series !== null ? await ctx.db.selectFrom('calendar_events').select(['id', 'starts_at']).where(inSeries(event)).execute() : [event]
    for (const { id, starts_at } of others) {
      const days = day(event.starts_at).until(day(starts_at)).days
      await ctx.db
        .updateTable('calendar_events')
        .set({ ...values, ...shifted(values, days, zone), updated_at: new Date() })
        .where('id', '=', id)
        .execute()
    }
  })
}

export async function deleteEvent(ctx: Context, event: CalendarEvent, wholeSeries: boolean): Promise<void> {
  const them = wholeSeries && event.series !== null ? inSeries(event) : sql<SqlBool>`id = ${event.id}`
  await ctx.db.deleteFrom('calendar_events').where(them).execute()
}

/** In this course only: a course restored from a backup has events of the same series. */
const inSeries = (event: CalendarEvent) => sql<SqlBool>`series = ${event.series} and course_id is not distinct from ${event.course_id}`

const zoned = (at: Date, zone: string) => Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(zone)

/** Whole days on the person's own clock, so nine o'clock stays nine o'clock when the clocks change. */
function shifted({ starts_at, ends_at }: Pick<EventValues, 'starts_at' | 'ends_at'>, days: number, zone: string) {
  const shift = (at: Date) => new Date(zoned(at, zone).add({ days }).epochMilliseconds)
  return { starts_at: shift(starts_at), ends_at: ends_at && shift(ends_at) }
}

/** For Module.on: the events of a group go with it. */
export const forgetGroup = async (ctx: Context, { groupId }: { groupId: number }): Promise<void> => {
  await ctx.db.deleteFrom('calendar_events').where('group_id', '=', groupId).execute()
}

/* Calendars brought in from elsewhere. The only writer of imported events. */

export type SubscriptionValues = Pick<CalendarSubscription, 'name' | 'type' | 'course_id' | 'url' | 'interval_minutes'>

/** The minutes between two updates that people can choose. */
export const syncIntervals = { 0: 'Never', 60: 'Every hour', 1440: 'Every day', 10080: 'Every week' } as const

/** From the address in values.url, or from the text of a file. The errors stand at the field "source". */
export async function importCalendar(ctx: Context, values: SubscriptionValues, text?: string): Promise<CalendarSubscription> {
  limitTries(ctx)
  const read = readCalendar(text ?? (await download(values.url ?? '')), await time.zoneOf(ctx))

  return inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const subscription = await ctx.db
      .insertInto('calendar_subscriptions')
      .values({ ...values, user_id: me(ctx), created_at: now, updated_at: now })
      .returningAll()
      .executeTakeFirstOrThrow()
    await replaceEvents(ctx, subscription, read)
    return subscription
  })
}

/** When the address does not answer with a calendar, the old events stay. */
export async function updateCalendar(ctx: Context, subscription: CalendarSubscription): Promise<void> {
  limitTries(ctx)
  await refresh(ctx, subscription)
}

/** With its events. */
export async function removeCalendar(ctx: Context, subscription: Pick<CalendarSubscription, 'id'>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.deleteFrom('calendar_events').where('subscription_id', '=', subscription.id).execute()
    await ctx.db.deleteFrom('calendar_subscriptions').where('id', '=', subscription.id).execute()
  })
}

/** Reads every calendar again whose time has come. Runs every 15 minutes. */
export async function refreshDue(ctx: Context): Promise<void> {
  const now = new Date()
  const due = await ctx.db
    .selectFrom('calendar_subscriptions')
    .selectAll()
    .where('url', 'is not', null)
    .where('interval_minutes', '>', 0)
    .where(sql<SqlBool>`(last_synced_at is null or last_synced_at + interval_minutes * interval '1 minute' <= ${now})`)
    .execute()

  for (const subscription of due) {
    const owner = await asOwner(ctx, sql`id = ${subscription.user_id}`)
    // Someone who left the course staff no longer feeds its calendar.
    if (!owner || !(await mayAdd(owner, subscription.type, subscription.course_id))) {
      await removeCalendar(ctx, subscription)
      continue
    }
    try {
      await refresh(owner, subscription)
    } catch {
      // Try again after the next interval instead of every run.
      await ctx.db.updateTable('calendar_subscriptions').set({ last_synced_at: now }).where('id', '=', subscription.id).execute()
    }
  }
}

/** For the core module. */
export const calendarJobs = [defineJob({ name: 'calendar-imports', every: '*/15 * * * *', run: refreshDue })]

/** The context of somebody who did not ask themselves. Null when their account is suspended or erased. */
async function asOwner(ctx: Context, where: ReturnType<typeof sql<SqlBool>>): Promise<(Context & { user: User }) | null> {
  const user = await ctx.db.selectFrom('users').select(userColumns).where(where).where('suspended_at', 'is', null).where('erased_at', 'is', null).executeTakeFirst()
  return user ? { ...ctx, user, session: null, memo: new Map() } : null
}

const refresh = async (ctx: Context, subscription: CalendarSubscription): Promise<void> =>
  replaceEvents(ctx, subscription, readCalendar(await download(subscription.url ?? ''), await time.zoneOf(ctx)))

async function replaceEvents(ctx: Context, { id, type, user_id, course_id }: CalendarSubscription, read: ImportedEvent[]): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const now = new Date()
    // First: two updates of one calendar at the same moment would each add the events.
    await ctx.db.updateTable('calendar_subscriptions').set({ last_synced_at: now, updated_at: now }).where('id', '=', id).execute()
    await ctx.db.deleteFrom('calendar_events').where('subscription_id', '=', id).execute()
    const rows: Insertable<DB['calendar_events']>[] = read.map((event) => ({ ...event, type, user_id, course_id, subscription_id: id, created_at: now, updated_at: now }))
    for (let from = 0; from < rows.length; from += 500) {
      await ctx.db
        .insertInto('calendar_events')
        .values(rows.slice(from, from + 500))
        .execute()
    }
  })
}

/** The site fetches the address, so nobody may use it to flood another one. */
const limitTries = (ctx: Context): void => limit(`calendar-import|${me(ctx)}`, 10, 60, 'Too many tries.')

const download = (url: string): Promise<string> => fetchOutside(url.trim().replace(/^webcals?:/i, 'https:'), { field: 'source' })

/* Taking the calendar out */

export type ExportOptions = { events: 'all' | 'courses' | 'groups' | 'user'; period: 'recent' | 'week' | 'month' | 'custom'; back?: number; ahead?: number }

const leftOut: Record<ExportOptions['events'], EventType[]> = {
  all: [],
  courses: ['site', 'group', 'user'],
  groups: ['site', 'course', 'user'],
  user: ['site', 'course', 'group'],
}

/** The reader's calendar as the text of an .ics file. back and ahead are days, for the custom period. */
export async function exportCalendar(ctx: Context, { events, period, back = 30, ahead = 60 }: ExportOptions): Promise<string> {
  const now = Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO('UTC')
  const today = now.startOfDay()
  const week = today.subtract({ days: today.dayOfWeek - 1 })
  const month = today.with({ day: 1 })
  const [from, to] = {
    recent: [now.subtract({ days: 5 }), now.add({ days: 60 })],
    week: [week, week.add({ weeks: 1 }).subtract({ seconds: 1 })],
    month: [month, month.add({ months: 1 }).subtract({ seconds: 1 })],
    custom: [now.subtract({ days: back }), now.add({ days: ahead })],
  }[period].map((at) => new Date(at.epochMilliseconds)) as [Date, Date]

  return writeCalendar(await entries(ctx, from, to, null, leftOut[events]), await settings.get(ctx, 'site_name'))
}

/** The secret in the address that other calendar programs follow. With `renew` the old address stops working at once. */
export async function calendarToken(ctx: Context, renew = false): Promise<string> {
  const token = randomBytes(20).toString('hex')
  const known = await ctx.db.selectFrom('users').select('calendar_token').where('id', '=', me(ctx)).executeTakeFirstOrThrow()
  if (known.calendar_token !== null && !renew) return known.calendar_token
  await ctx.db.updateTable('users').set({ calendar_token: token }).where('id', '=', me(ctx)).execute()
  return token
}

/** The owner of a feed, to read with exportCalendar(). Open to anyone with the secret address, because calendar programs cannot log in. Null: a 404. */
export const feedOwner = (ctx: Context, token: string) => asOwner(ctx, sql`calendar_token = ${token}`)
