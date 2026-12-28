import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import { type LogFilters, logFilters } from '../../../shared/site.ts'
import type { Kind } from '../../core/audit.ts'
import type { PersonContext } from '../../core/context.ts'
import { cell, line } from '../../core/csv.ts'
import { startDownload } from '../../core/download.ts'
import { disposition } from '../../core/files.ts'
import { askedFor, asPerson } from '../../core/http.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { time } from '../../core/time.ts'
import { allow, site } from '../../rights/index.ts'

export const perPage = 50

/** The start of a day in the zone of the reader, or of the day after. */
async function startOf(ctx: PersonContext, day: string, after = 0): Promise<Date | null> {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return null
  try {
    return await time.toUtc(ctx, Temporal.PlainDate.from(day).add({ days: after }).toString())
  } catch {
    return null
  }
}

async function matching(ctx: PersonContext, { person, course, event, from, to }: LogFilters) {
  const [start, end] = [await startOf(ctx, from), await startOf(ctx, to, 1)]
  let query = ctx.db.selectFrom('audit_events')
  if (event) query = query.where('audit_events.name', '=', event)
  if (start) query = query.where('audit_events.created_at', '>=', start)
  if (end) query = query.where('audit_events.created_at', '<', end)
  if (course) {
    query = query.where('audit_events.course_id', 'in', (e) =>
      e
        .selectFrom('courses')
        .select('courses.id')
        .where((either) => either.or([contains<'courses'>('courses.title', course)(either), contains<'courses'>('courses.code', course)(either)])),
    )
  }
  if (person) {
    query = query.where((e) => {
      const people = e
        .selectFrom('users')
        .select('users.id')
        .where((either) => either.or([contains<'users'>('users.name', person)(either), contains<'users'>('users.email', person)(either)]))
      // What they did and what happened to their account: a failed log in has nobody as the one who did it.
      // Marks are left out, because finding hidden work by name would tell whose it is.
      return e.or([e('audit_events.user_id', 'in', people), e.and([e('audit_events.subject_type', '=', 'user'), e('audit_events.subject_id', 'in', people)])])
    })
  }
  return query
}

/** The names of all events that ever happened here, for the filter. */
export async function eventNames(ctx: PersonContext): Promise<{ value: string; label: string }[]> {
  const rows = await ctx.db.selectFrom('audit_events').select('name').distinct().orderBy('name').execute()
  return rows.map(({ name }) => ({ value: name, label: eventName(name) }))
}

export async function logPage(ctx: PersonContext, filters: LogFilters, page: number) {
  const query = await matching(ctx, filters)
  const { total } = await query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const events = await read(
    query
      .orderBy('audit_events.created_at', 'desc')
      .orderBy('audit_events.id', 'desc')
      .limit(perPage)
      .offset((page - 1) * perPage),
  )
  // A changed welcome text can be long. The file has all of it.
  return { rows: (await inWords(ctx, events)).map((row) => ({ ...row, details: row.details.map((text) => cut(text)) })), total: Number(total), perPage }
}

export const cut = (text: string): string => (text.length > 300 ? `${text.slice(0, 300)}...` : text)

const read = (query: Awaited<ReturnType<typeof matching>>) =>
  query
    .leftJoin('users as actor', 'actor.id', 'audit_events.user_id')
    .leftJoin('courses as place', 'place.id', 'audit_events.course_id')
    .select([
      'audit_events.id',
      'audit_events.name',
      'audit_events.created_at',
      'audit_events.subject_type',
      'audit_events.subject_id',
      'audit_events.data',
      'audit_events.ip_address',
      'actor.name as who',
      'place.title as course',
    ])
    .execute()
type Event = Awaited<ReturnType<typeof read>>[number]

// ---- In words

/** "grade.changed" becomes "Grade changed". */
export const eventName = (name: string): string => {
  const words = name.replace(/[._]/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** "quiz_attempt" becomes "Quiz Attempt". */
const headline = (key: string): string => key.replace(/[._-]+/g, ' ').replace(/(?<=^| )\w/g, (letter) => letter.toUpperCase())

/** Data that holds the numbers of people. Their names stand under "Affected people". */
const peopleKeys = ['student_id', 'user_id', 'reviewer_id', 'people']
const maxNames = 10

const dataOf = ({ data }: Event): Record<string, unknown> => (typeof data === 'object' && data ? (data as Record<string, unknown>) : {})
const peopleIn = (event: Event): number[] =>
  peopleKeys
    .flatMap((key) => dataOf(event)[key])
    .filter((id) => (typeof id === 'number' && Number.isSafeInteger(id)) || (typeof id === 'string' && /^\d{1,15}$/.test(id)))
    .map(Number)

const details = (event: Event): string[] =>
  Object.entries(dataOf(event))
    // The log of a backup says with "people" whether they were in it.
    .filter(([key, value]) => !peopleKeys.includes(key) || typeof value === 'boolean')
    .map(([key, value]) => {
      const text = typeof value === 'boolean' ? (value ? 'yes' : 'no') : value === null ? 'empty' : typeof value === 'object' ? JSON.stringify(value) : String(value)
      return `${headline(key)}: ${text}`
    })

const inside = 'activity_id'
/** Where the things in the log stand: their table, the column with their name, whose they are and the activity they belong to. */
const things: Partial<Record<Kind, { table: string; title?: string; person?: string; activity?: string }>> = {
  user: { table: 'users', person: 'id' },
  cohort: { table: 'cohorts', title: 'name' },
  profile_field: { table: 'profile_fields', title: 'name' },
  policy: { table: 'policies', title: 'title' },
  data_request: { table: 'data_requests', person: 'user_id' },
  category: { table: 'categories', title: 'name' },
  course: { table: 'courses', title: 'title' },
  enrolment: { table: 'enrolments', person: 'user_id' },
  enrolment_method: { table: 'enrolment_methods', title: 'name' },
  group: { table: 'groups', title: 'name' },
  grouping: { table: 'groupings', title: 'name' },
  section: { table: 'sections', title: 'title' },
  activity: { table: 'activities', title: 'title' },
  submission: { table: 'submissions', person: 'user_id', activity: inside },
  quiz_attempt: { table: 'quiz_attempts', person: 'user_id', activity: inside },
  discussion: { table: 'discussions', title: 'title', activity: inside },
  post: { table: 'posts', person: 'user_id', activity: '(select activity_id from discussions where discussions.id = discussion_id)' },
  grade_item: { table: 'grade_items', title: 'title', activity: inside },
  grade: { table: 'grades', person: 'user_id', activity: '(select activity_id from grade_items where grade_items.id = grade_item_id)' },
  grade_category: { table: 'grade_categories', title: 'name' },
  scale: { table: 'scales', title: 'name' },
  outcome: { table: 'outcomes', title: 'name' },
  file: { table: 'files', title: 'name' },
  badge: { table: 'badges', title: 'name' },
  book_chapter: { table: 'book_chapters', title: 'title', activity: inside },
  wiki_page: { table: 'wiki_pages', title: 'title', activity: inside },
  record: { table: 'records', activity: inside },
  workshop_submission: { table: 'workshop_submissions', title: 'title', activity: inside },
  glossary_entry: { table: 'glossary_entries', activity: inside },
  lesson_attempt: { table: 'lesson_attempts', activity: inside },
  lti_tool: { table: 'lti_tools', title: 'name' },
}

type Thing = { kind: string; id: number; title: string | null; person: string | null; activity: string | null; hidden: boolean }

/** One question for everything that these events are about. What was deleted for good is not in the answer. */
async function thingsOf(ctx: PersonContext, events: Event[]): Promise<Map<string, Thing>> {
  const parts = [...Map.groupBy(events, (event) => event.subject_type)].flatMap(([kind, some]) => {
    const thing = things[kind as Kind]
    if (!thing) return []
    const { table, title = 'null', person = 'null', activity = 'null' } = thing
    return [
      sql`select ${kind}::text as kind, id, ${sql.raw(title)}::text as title, ${sql.raw(person)}::bigint as user_id, ${sql.raw(activity)}::bigint as activity_id
        from ${sql.table(table)} where id = ${oneOf(some.map((event) => event.subject_id as number))}`,
    ]
  })
  if (parts.length === 0) return new Map()
  // While names are hidden for marking, the log does not tell whose work it is either, also when the assignment was deleted.
  const { rows } = await sql<Thing>`
    select thing.kind, thing.id, thing.title, users.name as person, activities.title as activity,
      coalesce(activities.type = 'assignment' and assignments.blind and assignments.revealed_at is null, false) as hidden
    from (${sql.join(parts, sql` union all `)}) thing
    left join users on users.id = thing.user_id
    left join activities on activities.id = thing.activity_id
    left join assignments on assignments.activity_id = activities.id`.execute(ctx.db)
  return new Map(rows.map((row) => [`${row.kind} ${row.id}`, row]))
}

async function inWords(ctx: PersonContext, events: Event[]) {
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
    const title = thing?.title ?? thing?.activity
    return {
      id: event.id,
      at: event.created_at,
      who: event.who ?? 'System',
      affected: thing?.hidden ? 'Name hidden' : affected.slice(0, maxNames).join(', ') + (more > 0 ? ` and ${more} more` : '') || null,
      event: eventName(event.name),
      // A person is the affected person.
      record: !event.subject_type || event.subject_type === 'user' ? null : `${headline(event.subject_type)}${title ? `: ${title}` : ` #${event.subject_id}`}`,
      course: event.course,
      details: details(event),
      ip: event.ip_address,
    }
  })
}

// ---- As a file

const head = ['Time (UTC)', 'Who', 'Affected people', 'Event', 'Record', 'Course', 'Details', 'IP address']

/** Every entry that matches, the newest first. Written part by part, because a log can have millions. */
async function* linesOf(ctx: PersonContext, filters: LogFilters): AsyncGenerator<string> {
  // Excel reads the file as UTF-8 only with this mark at the start.
  yield `\ufeff${line(head)}\n`
  const query = await matching(ctx, filters)
  for (let before: number | null = null; ; ) {
    const events: Event[] = await read((before === null ? query : query.where('audit_events.id', '<', before)).orderBy('audit_events.id', 'desc').limit(500))
    const last = events.at(-1)
    if (!last) return
    before = last.id
    const rows = await inWords(ctx, events)
    yield rows
      .map(({ at, who, affected, event, record, course, details, ip }) =>
        [at.toISOString().slice(0, 19).replace('T', ' '), who, affected, event, record, course, details.join('; '), ip].map((text) => cell(text ?? '')),
      )
      .map((cells) => `${line(cells)}\n`)
      .join('')
  }
}

export function serveLogs(app: FastifyInstance): void {
  app.get(
    '/admin/audit/export',
    asPerson(async (ctx, request, reply) => {
      allow(await site.viewAuditLog(ctx))
      const filters = logFilters.parse(Object.fromEntries(Object.keys(logFilters.shape).map((key) => [key, (askedFor(request, key) ?? '').slice(0, 255)])))
      await startDownload(ctx, 'logs.downloaded')
      return reply
        .type('text/csv; charset=utf-8')
        .header('Content-Disposition', disposition(`logs-${new Date().toISOString().slice(0, 10)}.csv`))
        .header('Cache-Control', 'private, no-store')
        .send(Readable.from(linesOf(ctx, filters)))
    }),
  )
}
