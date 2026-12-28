import { type Expression, type SqlBool, sql } from 'kysely'
import { type LogFilters, logOrigins, maxLogLines } from '../../../shared/reports.ts'
import { showTime } from '../../../shared/time.ts'
import type { Course } from '../../core/activities.ts'
import type { Kind } from '../../core/audit.ts'
import type { PersonContext } from '../../core/context.ts'
import type { Cell } from '../../core/download.ts'
import { limitCourse } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { cut, eventName } from '../site/logs.ts'

/** The log of one course, in words. Callers ask for the right first. */

export const perPage = 100
type Condition = Expression<SqlBool>

/** The last word of an event says what happened. Whatever is not listed here is an update. */
const words = {
  view: ['viewed', 'downloaded'],
  create: ['created', 'added', 'started', 'submitted', 'imported', 'restored'],
  delete: ['deleted', 'removed', 'ended'],
}
const participating = [
  'course.viewed',
  'activity.viewed',
  'submission.submitted',
  'attempt.started',
  'attempt.submitted',
  'attempt.abandoned',
  'wiki.page_created',
  'wiki.page_updated',
]
/** First words of events about running the course. What is in neither list is teaching. */
const running = ['enrolment', 'enrolment_method', 'group', 'role', 'backup', 'cohort']

/** What sits inside an activity: its table, whose it is, and what leads to the activity when the row itself does not. */
type Inside = { table: string; person?: string; through?: [table: string, column: string] }
const inside: Partial<Record<Kind, Inside>> = {
  submission: { table: 'submissions', person: 'user_id' },
  quiz_attempt: { table: 'quiz_attempts', person: 'user_id' },
  discussion: { table: 'discussions' },
  grade_item: { table: 'grade_items' },
  wiki_page: { table: 'wiki_pages' },
  workshop_submission: { table: 'workshop_submissions' },
  record: { table: 'records' },
  glossary_entry: { table: 'glossary_entries' },
  lesson_attempt: { table: 'lesson_attempts' },
  post: { table: 'posts', person: 'user_id', through: ['discussions', 'discussion_id'] },
  grade: { table: 'grades', person: 'user_id', through: ['grade_items', 'grade_item_id'] },
}
const rowsOf = ({ table, through }: Inside) =>
  through
    ? { from: sql`${sql.table(table)} thing join ${sql.table(through[0])} around on around.id = thing.${sql.ref(through[1])}`, activity: sql`around.activity_id` }
    : { from: sql`${sql.table(table)} thing`, activity: sql`thing.activity_id` }

/** What was deleted counts, too. */
const isInside = (activityIds: number[]): Condition =>
  sql`(${sql.join(
    Object.entries(inside).map(([kind, one]) => {
      const { from, activity } = rowsOf(one)
      return sql`(subject_type = ${kind} and subject_id in (select thing.id from ${from} where ${activity} = ${oneOf(activityIds)}))`
    }),
    sql` or `,
  )})`

/** In .where() on 'assignments': while names are hidden for marking. */
export const hidesNames = sql<SqlBool>`(assignments.blind and assignments.revealed_at is null)`

/**
 * Assignments that hide names, deleted ones too. A list about one person or group leaves their work and marks out: being
 * in that list would tell whose they are.
 */
const nameless = async (ctx: PersonContext, course: Course, { person, group }: LogFilters): Promise<number[]> => {
  if (!person && !group) return []
  const rows = await ctx.db
    .selectFrom('assignments')
    .innerJoin('activities', 'activities.id', 'assignments.activity_id')
    .select('activities.id')
    .where('activities.course_id', '=', course.id)
    .where(hidesNames)
    .execute()
  return rows.map((row) => row.id)
}

/** The start of this day for the reader, and of the day after. */
async function dayOf(ctx: PersonContext, text: string): Promise<[Date, Date] | null> {
  try {
    const day = Temporal.PlainDate.from(text)
    return [await time.toUtc(ctx, day.toString()), await time.toUtc(ctx, day.add({ days: 1 }).toString())]
  } catch {
    // Typed into the address.
    return null
  }
}

async function matching(ctx: PersonContext, course: Course, filters: LogFilters, leftOut: number[]) {
  const { group, person, activityId, action, level, origin } = filters
  const ends = (list: string[]): Condition =>
    sql`(${sql.join(
      list.map((word) => sql`audit_events.name like ${`%${word}`}`),
      sql` or `,
    )})`
  const runs: Condition = sql`(${sql.join(
    running.map((word) => sql`audit_events.name like ${`${word.replaceAll('_', '\\_')}.%`}`),
    sql` or `,
  )})`
  const day = await dayOf(ctx, filters.day)
  return (
    ctx.db
      .selectFrom('audit_events')
      .where('audit_events.course_id', '=', course.id)
      .where(await limitCourse(ctx, course, 'audit_events.user_id', group || null))
      .$if(person > 0, (all) => all.where('audit_events.user_id', '=', person))
      // An event about nothing in particular has no subject, and a plain "not" would drop it.
      .$if(leftOut.length > 0, (all) => all.where(sql<SqlBool>`(subject_type is null or not ${isInside(leftOut)})`))
      .$if(activityId > 0, (all) => all.where(sql<SqlBool>`((subject_type = 'activity' and subject_id = ${activityId}) or ${isInside([activityId])})`))
      .$if(action !== '', (all) => all.where(action === '' || action === 'update' ? sql<SqlBool>`not ${ends(Object.values(words).flat())}` : ends(words[action])))
      .$if(level === 'participating', (all) => all.where('audit_events.name', 'in', participating))
      .$if(level === 'other', (all) => all.where(runs))
      .$if(level === 'teaching', (all) => all.where('audit_events.name', 'not in', participating).where(sql<SqlBool>`not ${runs}`))
      .$if(origin !== '', (all) => all.where('audit_events.user_id', origin === 'web' ? 'is not' : 'is', null))
      .$if(day !== null, (all) => all.where('audit_events.created_at', '>=', day?.[0] as Date).where('audit_events.created_at', '<', day?.[1] as Date))
  )
}

const read = (query: Awaited<ReturnType<typeof matching>>, limit: number, offset = 0) =>
  query
    .leftJoin('users as actor', 'actor.id', 'audit_events.user_id')
    .select([
      'audit_events.id',
      'audit_events.name',
      'audit_events.created_at',
      'audit_events.user_id',
      'audit_events.subject_type',
      'audit_events.subject_id',
      'audit_events.data',
      'audit_events.ip_address',
      'actor.name as who',
    ])
    .orderBy('audit_events.created_at', 'desc')
    .orderBy('audit_events.id', 'desc')
    .limit(limit)
    .offset(offset)
    .execute()
type Event = Awaited<ReturnType<typeof read>>[number]

export async function readLog(ctx: PersonContext, course: Course, filters: LogFilters, page: number) {
  const leftOut = await nameless(ctx, course, filters)
  const query = await matching(ctx, course, filters, leftOut)
  const [{ total }, events, people, activities] = await Promise.all([
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    read(query, perPage, (page - 1) * perPage),
    // Everybody who was ever here did something.
    ctx.db
      .selectFrom('users')
      .select(['id as value', 'name as label'])
      .where('id', 'in', (e) => e.selectFrom('enrolments').select('user_id').where('course_id', '=', course.id))
      .orderBy('name')
      .orderBy('id')
      .execute(),
    ctx.db
      .selectFrom('activities')
      .select(['id as value', 'title as label'])
      .where('course_id', '=', course.id)
      .where('deleted_at', 'is', null)
      .orderBy('title')
      .orderBy('id')
      .execute(),
  ])
  return { people, activities, leavesOut: leftOut.length > 0, total: Number(total), perPage, rows: (await inWords(ctx, course, events)).map(short) }
}

const everything: LogFilters = { group: 0, person: 0, day: '', activityId: 0, action: '', level: '', origin: '' }

export async function readLive(ctx: PersonContext, course: Course) {
  const events = await read(await matching(ctx, course, everything, []), perPage)
  return { newest: perPage, rows: (await inWords(ctx, course, events)).map(short) }
}

/** A changed welcome text can be long. The file has all of it. */
const short = ({ details, ...row }: Line) => ({ ...row, description: details.map(cut).join('; ') })

// ---- In words

/** "quiz_attempt" becomes "Quiz Attempt". */
const headline = (key: string): string => key.replace(/[._-]+/g, ' ').replace(/(?<=^| )\w/g, (letter) => letter.toUpperCase())

/** Data that holds the numbers of people. They stand under "Affected user". */
const peopleKeys = ['student_id', 'user_id', 'reviewer_id', 'people']
/** Adding a whole year to a group is one event. */
const maxNames = 10

const dataOf = ({ data }: Event): Record<string, unknown> => (typeof data === 'object' && data ? (data as Record<string, unknown>) : {})
const peopleIn = (event: Event): number[] =>
  peopleKeys
    .flatMap((key) => dataOf(event)[key])
    .map((id) => (typeof id === 'number' || (typeof id === 'string' && /^\d{1,15}$/.test(id)) ? Number(id) : 0))
    .filter((id) => Number.isSafeInteger(id) && id > 0)

const detailsOf = (event: Event): string[] =>
  Object.entries(dataOf(event))
    // The log of a backup says with "people" whether they were in it.
    .filter(([key, value]) => !peopleKeys.includes(key) || typeof value === 'boolean')
    .map(([key, value]) => {
      const text = typeof value === 'boolean' ? (value ? 'yes' : 'no') : value === null ? 'empty' : typeof value === 'object' ? JSON.stringify(value) : String(value)
      return `${headline(key)}: ${text}`
    })

type Thing = { kind: string; id: number; person: string | null; activity: string | null; hidden: boolean }

/** Whose the things are that these events are about, and the activity they belong to, in one question. */
async function thingsOf(ctx: PersonContext, events: Event[]): Promise<Map<string, Thing>> {
  const none = sql`null::bigint`
  const parts = [...Map.groupBy(events, (event) => event.subject_type)].flatMap(([kind, some]) => {
    const one = inside[kind as Kind]
    const part = one
      ? { ...rowsOf(one), person: one.person ? sql`thing.${sql.ref(one.person)}` : none }
      : {
          user: { from: sql`users thing`, person: sql`thing.id`, activity: none },
          enrolment: { from: sql`enrolments thing`, person: sql`thing.user_id`, activity: none },
          activity: { from: sql`activities thing`, person: none, activity: sql`thing.id` },
        }[kind ?? '']
    if (!part) return []
    const ids = oneOf(some.map((event) => event.subject_id as number))
    return [sql`select ${kind}::text as kind, thing.id, ${part.person} as user_id, ${part.activity} as activity_id from ${part.from} where thing.id = ${ids}`]
  })
  if (parts.length === 0) return new Map()
  // While names are hidden for marking, the log does not tell whose work it is either, also when the assignment was deleted.
  const { rows } = await sql<Thing>`
    select thing.kind, thing.id, users.name as person, activities.title as activity,
      coalesce(thing.kind <> 'activity' and activities.type = 'assignment' and ${hidesNames}, false) as hidden
    from (${sql.join(parts, sql` union all `)}) thing
    left join users on users.id = thing.user_id
    left join activities on activities.id = thing.activity_id
    left join assignments on assignments.activity_id = activities.id`.execute(ctx.db)
  return new Map(rows.map((row) => [`${row.kind} ${row.id}`, row]))
}

type Line = Awaited<ReturnType<typeof inWords>>[number]

async function inWords(ctx: PersonContext, course: Course, events: Event[]) {
  const [about, people] = await Promise.all([
    thingsOf(ctx, events),
    ctx.db
      .selectFrom('users')
      .select(['id', 'name'])
      .where('id', '=', oneOf([...new Set(events.flatMap(peopleIn))]))
      .execute(),
  ])
  const names = new Map(people.map(({ id, name }) => [id, name]))

  return events.map((event) => {
    const thing = about.get(`${event.subject_type} ${event.subject_id}`)
    const affected = thing?.person ? [thing.person] : [...new Set(peopleIn(event))].flatMap((id) => names.get(id) ?? [])
    const more = affected.length - maxNames
    const hidden = thing?.hidden === true
    return {
      id: event.id,
      at: event.created_at,
      who: hidden ? 'Name hidden' : (event.who ?? 'System'),
      affected: hidden ? 'Name hidden' : affected.slice(0, maxNames).join(', ') + (more > 0 ? ` and ${more} more` : '') || '-',
      context: thing?.activity ?? course.title,
      component: headline(event.name.split('.')[0] ?? ''),
      event: eventName(event.name),
      details: hidden ? [] : detailsOf(event),
      origin: logOrigins[event.user_id === null ? 'cli' : 'web'],
      ip: hidden ? '' : (event.ip_address ?? ''),
    }
  })
}

// ---- As a file

export const logHead = ['Time', 'User full name', 'Affected user', 'Event context', 'Component', 'Event name', 'Description', 'Origin', 'IP address']

/** shortcut: at most 20,000 lines in one file, which the page says; make the file in the background when a course needs more. */
export async function logTable(ctx: PersonContext, course: Course, filters: LogFilters): Promise<Cell[][]> {
  const query = await matching(ctx, course, filters, await nameless(ctx, course, filters))
  const [events, zone, clock] = [await read(query, maxLogLines), await time.zoneOf(ctx), await time.clockOf(ctx)]
  const rows: Cell[][] = []
  for (let at = 0; at < events.length; at += 1000) {
    for (const line of await inWords(ctx, course, events.slice(at, at + 1000))) {
      const { who, affected, context, component, event, details, origin, ip } = line
      rows.push([showTime(line.at, zone, clock), who, affected, context, component, event, details.join('; '), origin, ip])
    }
  }
  return rows
}
