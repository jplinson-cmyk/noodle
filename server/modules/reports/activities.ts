import { type RawBuilder, type SqlBool, sql } from 'kysely'
import { sectionTitle } from '../../../shared/course.ts'
import type { CompletionFilters, ParticipationFilters } from '../../../shared/reports.ts'
import { activityTypeOf, type Course } from '../../core/activities.ts'
import { setByStaff, tracksCompletion } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import type { Cell } from '../../core/download.ts'
import { found, missing } from '../../core/errors.ts'
import { courseChoices, limitCourse, reaches } from '../../core/groups.ts'
import { courseReports } from '../../core/menus.ts'
import { contents, type ListedActivity, type ListedSection } from '../../core/outline.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { isYes, course as rights } from '../../rights/index.ts'
import { hidesNames, perPage } from './log.ts'

/** The reports about the activities of a course. Callers ask for the right first. */

/** What stands around every report: the way to the others, and the groups to choose from. */
export async function readFrame(ctx: PersonContext, course: Course) {
  const [reports, groups] = await Promise.all([courseReports(ctx, course), courseChoices(ctx, course)])
  return { code: course.code, reports: reports.map(({ label, url }) => ({ label, url })), groups: groups.map(({ id, name }) => ({ value: id, label: name })) }
}

/** People with access now whom the reader may see. */
const people = async (ctx: PersonContext, course: Course, group: number, role: string) =>
  ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .where('enrolments.course_id', '=', course.id)
    .where(isCurrent())
    .where(await limitCourse(ctx, course, 'enrolments.user_id', group || null))
    .$if(role !== 'any', (all) => all.where('enrolments.role', '=', role))

const pageOf = <Query extends Awaited<ReturnType<typeof people>>>(query: Query, page: number) =>
  query
    .select(['enrolments.id as enrolmentId', 'users.id', 'users.name', 'users.email'])
    .orderBy('users.name')
    .orderBy('enrolments.id')
    .$if(page > 0, (all) => all.limit(perPage).offset((page - 1) * perPage))
    .execute()
const count = async (query: Awaited<ReturnType<typeof people>>): Promise<number> =>
  Number((await query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()).total)

/** What stands in a subsection belongs to the section around it. */
const within = (section: ListedSection): ListedActivity[] => section.activities.flatMap((activity) => [activity, ...(activity.subsection?.activities ?? [])])

const shown = (activity: ListedActivity) => {
  const { icon, category } = activityTypeOf(activity)
  return { id: activity.id, title: activity.title, icon, category }
}

/** Nothing happens in them. */
const without = ['label', 'subsection']

// ---- Activity report

export async function readViews(ctx: PersonContext, course: Course, group: number) {
  const [sections, zone, rows] = await Promise.all([
    contents(ctx, course),
    time.zoneOf(ctx),
    ctx.db
      .selectFrom('audit_events')
      .select((e) => ['subject_id', e.fn.countAll<number>().as('views'), e.fn.count<number>('user_id').distinct().as('people'), e.fn.max('created_at').as('last')])
      .where('course_id', '=', course.id)
      .where('name', '=', 'activity.viewed')
      .where('subject_type', '=', 'activity')
      .where(await limitCourse(ctx, course, 'audit_events.user_id', group || null))
      .groupBy('subject_id')
      .execute(),
  ])
  const views = new Map(rows.map(({ subject_id, views, people, last }) => [subject_id, { views: Number(views), people: Number(people), last }]))
  return {
    sections: sections
      .map((section) => ({
        id: section.id,
        title: sectionTitle(section, course, zone),
        activities: within(section)
          .filter((activity) => !without.includes(activity.type))
          .map((activity) => ({ ...shown(activity), seen: views.get(activity.id) ?? null })),
      }))
      .filter((section) => section.activities.length > 0),
  }
}

// ---- Participation

/** Where people's work is kept: whose and when. Feedback is left out because it can be anonymous. */
const posts: Record<string, (activityId: number) => RawBuilder<unknown>> = {
  assignment: (id) => sql`select user_id, submitted_at as at from submissions where activity_id = ${id}`,
  quiz: (id) => sql`select user_id, started_at as at from quiz_attempts where activity_id = ${id}`,
  choice: (id) => sql`select user_id, created_at as at from choice_answers where activity_id = ${id}`,
  glossary: (id) => sql`select user_id, created_at as at from glossary_entries where activity_id = ${id} and deleted_at is null`,
  database: (id) => sql`select user_id, created_at as at from records where activity_id = ${id} and deleted_at is null`,
  workshop: (id) => sql`select user_id, submitted_at as at from workshop_submissions where activity_id = ${id}`,
  forum: (id) => sql`select posts.user_id, posts.created_at as at from posts join discussions on discussions.id = posts.discussion_id
    where discussions.activity_id = ${id} and discussions.deleted_at is null and posts.deleted_at is null`,
  wiki: (id) => sql`select wiki_versions.user_id, wiki_versions.created_at as at from wiki_versions join wiki_pages on wiki_pages.id = wiki_versions.wiki_page_id
    where wiki_pages.activity_id = ${id}`,
}
const views = (id: number) => sql`select user_id, created_at as at from audit_events where name = 'activity.viewed' and subject_type = 'activity' and subject_id = ${id}`

/** Each time somebody did it, or null when this kind of activity has nothing to count. */
function deedsIn({ id, type }: { id: number; type: string }, { action, period }: ParticipationFilters): RawBuilder<unknown> | null {
  const source = action === 'posts' ? posts[type]?.(id) : views(id)
  const since = period ? sql`and at >= ${new Date(Date.now() - period * 86_400_000)}` : sql``
  return source ? sql`(select user_id from (${source}) each where at is not null ${since}) deed` : null
}

const choices = (ctx: PersonContext, course: Course) =>
  ctx.db
    .selectFrom('activities')
    .select(['id', 'title', 'type'])
    .where('course_id', '=', course.id)
    .where('deleted_at', 'is', null)
    .where('type', 'not in', without)
    .orderBy('title')
    .orderBy('id')
    .execute()

export async function readParticipation(ctx: PersonContext, course: Course, filters: ParticipationFilters, page: number) {
  const activities = await choices(ctx, course)
  const activity = activities.find((one) => one.id === filters.activityId)
  const deeds = activity ? deedsIn(activity, filters) : null
  const answer = {
    activities: activities.map(({ id, title }) => ({ value: id, label: title })),
    /** The chosen one. */
    title: activity?.title ?? null,
    isCounted: deeds !== null,
    perPage,
  }
  if (!deeds) return { ...answer, total: 0, people: [] }

  const query = await people(ctx, course, filters.group, filters.role)
  const [rows, total] = await Promise.all([pageOf(query, page), count(query)])
  const { rows: counts } = await sql<{ user_id: number; times: number }>`
    select user_id, count(*)::int as times from ${deeds} where user_id = ${oneOf(rows.map((row) => row.id))} group by user_id`.execute(ctx.db)
  const times = new Map(counts.map((row) => [row.user_id, row.times]))
  // Messages go by enrolment, as in the list of participants.
  return { ...answer, total, people: rows.map((row) => ({ id: row.enrolmentId, name: row.name, times: times.get(row.id) ?? 0 })) }
}

/** The enrolments of everybody in the list who did nothing, on every page. */
export async function readIdle(ctx: PersonContext, course: Course, filters: ParticipationFilters): Promise<number[]> {
  const activity = found((await choices(ctx, course)).find((one) => one.id === filters.activityId))
  const deeds = deedsIn(activity, filters) ?? missing()
  const query = await people(ctx, course, filters.group, filters.role)
  const rows = await query.where(sql<SqlBool>`not exists (select from ${deeds} where deed.user_id = enrolments.user_id)`).select('enrolments.id').orderBy('enrolments.id').execute()
  return rows.map((row) => row.id)
}

// ---- Activity completion

type Student = { id: number; name: string; email: string }

const columnsOf = (sections: ListedSection[]) => sections.flatMap(within).filter((activity) => activity.completion_rule !== 'none')

/** Without accents, so "Élodie" stands under E. */
const initial = (word: RawBuilder<string>, letter: string) => sql<SqlBool>`translate(upper(left(normalize(${word}, NFKD), 1)), 'ØŁĐÆŒÞ', 'OLDAOT') = ${letter}`

async function students(ctx: PersonContext, course: Course, { group, first, last }: Omit<CompletionFilters, 'section'>) {
  return (await people(ctx, course, group, 'student'))
    .$if(first !== '', (all) => all.where(initial(sql`trim(users.name)`, first)))
    .$if(last !== '', (all) => all.where(initial(sql`regexp_replace(trim(users.name), '^.* ', '')`, last)))
}

/** For each student, in the order of the activities. Null: not done. */
async function cellsOf(ctx: PersonContext, activities: ListedActivity[], some: Student[]) {
  const ids = oneOf(activities.map((activity) => activity.id))
  const theirs = oneOf(some.map((student) => student.id))
  const [done, failed, nameless] = await Promise.all([
    ctx.db.selectFrom('activity_completions').select(['user_id', 'activity_id', 'completed_at', 'set_by']).where('activity_id', '=', ids).where('user_id', '=', theirs).execute(),
    // Marked, but below the pass mark.
    ctx.db
      .selectFrom('grades')
      .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
      .select(['grades.user_id', 'grade_items.activity_id'])
      .where('grades.user_id', '=', theirs)
      .where('grade_items.activity_id', '=', oneOf(activities.filter((activity) => activity.completion_rule === 'passed').map((activity) => activity.id)))
      .where('grade_items.deleted_at', 'is', null)
      .whereRef('grades.points', '<', 'grade_items.pass_points')
      .execute(),
    // While names are hidden for marking, the time work came in would tell whose it is. So it would for an anonymous answer.
    ctx.db
      .selectFrom('assignments')
      .select('activity_id')
      .where('activity_id', '=', ids)
      .where(hidesNames)
      .unionAll((e) => e.selectFrom('feedbacks').select('activity_id').where('activity_id', '=', ids).where('is_anonymous', '=', true))
      .execute(),
  ])
  const key = (row: { user_id: number; activity_id: number | null }) => `${row.user_id} ${row.activity_id}`
  const [rows, low, timeless] = [new Map(done.map((row) => [key(row), row])), new Set(failed.map(key)), new Set(nameless.map((row) => row.activity_id))]
  return some.map((student) =>
    activities.map((activity) => {
      const at = key({ user_id: student.id, activity_id: activity.id })
      const row = rows.get(at)
      if (row) return { state: 'done' as const, at: timeless.has(activity.id) ? null : row.completed_at, byStaff: row.set_by !== null }
      return low.has(at) ? { state: 'failed' as const } : null
    }),
  )
}

export async function readCompletion(ctx: PersonContext, course: Course, { section, ...filters }: CompletionFilters, page: number) {
  const canEdit = isYes(await rights.update(ctx, course))
  if (!(await tracksCompletion(ctx, course))) return { isOn: false, canEdit, sections: [], activities: [], total: 0, perPage, students: [] }
  const [sections, zone, query] = await Promise.all([contents(ctx, course), time.zoneOf(ctx), students(ctx, course, filters)])
  const activities = columnsOf(section ? sections.filter((one) => one.id === section) : sections)
  const [rows, total] = await Promise.all([pageOf(query, page), count(query)])
  const cells = await cellsOf(ctx, activities, rows)
  return {
    isOn: true,
    canEdit,
    sections: sections.map((one) => ({ value: one.id, label: sectionTitle(one, course, zone) })),
    activities: activities.map((activity) => ({ ...shown(activity), byHand: activity.completion_rule === 'manual' })),
    total,
    perPage,
    students: rows.map(({ id, name }, place) => ({ id, name, cells: cells[place] ?? [] })),
  }
}

/** Staff can say someone is done, or not done, whatever the activity asks for. */
export async function setCompletion(ctx: PersonContext, course: Course, { activityId, userId, done }: { activityId: number; userId: number; done: boolean }): Promise<void> {
  if (!(await tracksCompletion(ctx, course))) missing()
  const activity = found(columnsOf(await contents(ctx, course)).find((one) => one.id === activityId))
  const student = await (await people(ctx, course, 0, 'student')).select('users.id').where('users.id', '=', userId).executeTakeFirst()
  if (!student || !(await reaches(ctx, activity, userId))) missing()
  await setByStaff(ctx, activity, userId, done)
}

/** Every student who fits the filters, not only those on the page. */
export async function completionTable(ctx: PersonContext, course: Course, { section, ...filters }: CompletionFilters): Promise<{ head: string[]; rows: Cell[][] }> {
  if (!(await tracksCompletion(ctx, course))) missing()
  const sections = await contents(ctx, course)
  const activities = columnsOf(section ? sections.filter((one) => one.id === section) : sections)
  const some = await pageOf(await students(ctx, course, filters), 0)
  const cells = await cellsOf(ctx, activities, some)
  const words = async (cell: (typeof cells)[number][number]) => (cell === null ? '' : cell.state === 'failed' ? 'Did not pass' : (await time.show(ctx, cell.at)) || 'Done')
  return {
    head: ['Name', 'Email', ...activities.map((activity) => activity.title)],
    rows: await Promise.all(some.map(async ({ name, email }, place) => [name, email, ...(await Promise.all((cells[place] ?? []).map(words)))])),
  }
}
