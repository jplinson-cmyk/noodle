import { type SqlBool, sql } from 'kysely'
import { type TimelineChoices, timelineChoices } from '../../../shared/home.ts'
import { type Activity, activityTypeOf } from '../../core/activities.ts'
import { closedIds } from '../../core/availability.ts'
import { type Deadline, deadlines } from '../../core/calendar.ts'
import type { PersonContext } from '../../core/context.ts'
import { limit, visibleGroups } from '../../core/groups.ts'
import { preferences } from '../../core/preferences.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { isFuture, isPast } from '../../rights/facts.ts'
import { hasEnded } from '../../rights/index.ts'
import { myCourses } from './courses.ts'
import { startOfToday } from './days.ts'

/** What somebody has to do next: work due as a student, and work waiting for a mark as a teacher. */

export type TimelineRow = {
  activityId: number
  courseId: number
  course: string
  title: string
  /** "Assignment": people search for it, too. */
  type: string
  icon: string
  category: string
  at: Date | null
  overdue: boolean
  note: string
  url: string
  action: string | null
}

const day = 24 * 3600 * 1000
/** Days ahead. The two others say themselves how far they look. */
const ahead = { week: 7, month: 30, quarter: 91, half: 182 }

const standard: TimelineChoices = { filter: 'all', sort: 'dates' }

export async function chooseTimeline(ctx: PersonContext, chosen: Partial<TimelineChoices>): Promise<void> {
  for (const [name, value] of Object.entries(chosen)) await preferences.set(ctx, ctx.user.id, `timeline.${name}`, value)
}

export async function timeline(ctx: PersonContext) {
  const [courses, filter, sort] = await Promise.all([
    myCourses(ctx),
    preferences.get(ctx, ctx.user.id, 'timeline.filter', standard.filter),
    preferences.get(ctx, ctx.user.id, 'timeline.sort', standard.sort),
  ])
  const chosen = timelineChoices.catch(standard).parse({ filter, sort })
  const window = await windowOf(ctx, chosen.filter)
  const names = new Map(courses.map((course) => [course.id, course.title]))
  const taught = courses.filter((course) => course.role !== 'student').map((course) => course.id)
  const ended = new Set(courses.filter(hasEnded).map((course) => course.id))
  const rows = [
    ...(await learning(ctx, window, chosen.filter, ended)),
    ...(chosen.filter === 'overdue' ? [] : await marking(ctx, taught, chosen.filter === 'all' ? null : window, names)),
  ]
  // Without a date it comes last.
  rows.sort((a, b) => (a.at?.getTime() ?? Number.POSITIVE_INFINITY) - (b.at?.getTime() ?? Number.POSITIVE_INFINITY) || a.activityId - b.activityId)
  return { chosen, courses: courses.map(({ id, title }) => ({ id, title })), rows }
}

/** Work more than two weeks late drops off the list and stays in the calendar. */
async function windowOf(ctx: PersonContext, filter: TimelineChoices['filter']): Promise<[Date, Date]> {
  const now = Date.now()
  if (filter === 'overdue') return [new Date(now - 14 * day), new Date(now)]
  if (filter === 'all') return [new Date(now - 14 * day), new Date(now + 5 * 366 * day)]
  return [await startOfToday(ctx), new Date(now + ahead[filter] * day)]
}

const rowOf = (activity: Activity, course: string): Pick<TimelineRow, 'activityId' | 'courseId' | 'course' | 'title' | 'type' | 'icon' | 'category'> => {
  const { label, icon, category } = activityTypeOf(activity)
  return { activityId: activity.id, courseId: activity.course_id, course, title: activity.title, type: label, icon, category }
}

const actions: Record<string, string> = {
  assignment: 'Add submission',
  quiz: 'Attempt quiz',
  feedback: 'Answer the questions',
  choice: 'Make a choice',
  lesson: 'Start lesson',
}

/** Unfinished work this person can do now. */
async function learning(ctx: PersonContext, [from, to]: [Date, Date], filter: TimelineChoices['filter'], ended: Set<number>): Promise<TimelineRow[]> {
  const [due, closed] = await Promise.all([deadlines(ctx, from, to), closedIds(ctx, ctx.user.id)])
  /** Past due without being overdue means there is nothing to hand in. Due later but already closed means more time for this person. */
  const canStart = ({ activity, course, due_at, overdue }: Deadline) =>
    !isFuture(activity.opens_at) && !ended.has(course.id) && (isFuture(due_at) || (overdue && !isPast(activity.closes_at)))
  return due
    .filter((one) => one.learner && !one.done && !closed.includes(one.activity.id) && canStart(one) && (filter !== 'overdue' || one.overdue))
    .map(({ activity, course, due_at, overdue }) => ({
      ...rowOf(activity, course.title),
      at: due_at,
      overdue,
      note: `${activityTypeOf(activity).label} is due`,
      url: `/activities/${activity.id}`,
      action: actions[activity.type] ?? null,
    }))
}

/** For .where(): somebody who still learns in the course of the activity. */
const stillLearns = (person: string) =>
  sql<SqlBool>`exists (select from enrolments where enrolments.user_id = ${sql.ref(person)} and enrolments.course_id = activities.course_id and enrolments.role = 'student' and ${isCurrent()})`

const waitingWork = sql<SqlBool>`(submissions.status = 'submitted'
  and not exists (select from submissions newer where newer.activity_id = submissions.activity_id and newer.user_id = submissions.user_id and newer.number > submissions.number)
  and (submissions.group_id is not null or ${stillLearns('submissions.user_id')}))`

/** How much waits in each activity. `where` leaves out what this person does not mark. */
async function waiting(ctx: PersonContext, work: SqlWhere, tries: SqlWhere): Promise<Map<number, { submissions: number; attempts: number }>> {
  const counts = new Map<number, { submissions: number; attempts: number }>()
  const read = async (key: 'submissions' | 'attempts', rows: Promise<{ id: number; n: number }[]>) => {
    for (const { id, n } of await rows) counts.set(id, { submissions: 0, attempts: 0, ...counts.get(id), [key]: Number(n) })
  }
  await read(
    'submissions',
    ctx.db
      .selectFrom('activities')
      .innerJoin('submissions', 'submissions.activity_id', 'activities.id')
      .select((eb) => ['activities.id', eb.fn.countAll<number>().as('n')])
      .where('activities.deleted_at', 'is', null)
      .where(waitingWork)
      .where(work)
      .groupBy('activities.id')
      .execute(),
  )
  await read(
    'attempts',
    ctx.db
      .selectFrom('activities')
      .innerJoin('quiz_attempts', 'quiz_attempts.activity_id', 'activities.id')
      .select((eb) => ['activities.id', eb.fn.countAll<number>().as('n')])
      .where('activities.deleted_at', 'is', null)
      .where('quiz_attempts.status', '=', 'submitted')
      .where(stillLearns('quiz_attempts.user_id'))
      .where(tries)
      .groupBy('activities.id')
      .execute(),
  )
  return counts
}
type SqlWhere = ReturnType<typeof sql<SqlBool>>

/** Work waiting for this person to mark. Students who are no longer in the course are left out. */
async function marking(ctx: PersonContext, courseIds: number[], window: [Date, Date] | null, names: Map<number, string>): Promise<TimelineRow[]> {
  if (courseIds.length === 0) return []
  const inside = sql<SqlBool>`(activities.course_id = ${oneOf(courseIds)} and ${window ? sql`activities.due_at between ${window[0]} and ${window[1]}` : sql`true`})`
  const counts = await waiting(ctx, inside, inside)
  if (counts.size === 0) return []
  const activities = await ctx.db
    .selectFrom('activities')
    .selectAll()
    .where('id', '=', oneOf([...counts.keys()]))
    .execute()

  // With separate groups an assistant marks only the work of their own. What shares its groups is asked for once, and together.
  const alike = Map.groupBy(activities, ({ course_id, grouping_id, group_mode }) => `${course_id} ${grouping_id} ${group_mode}`)
  const limits = await Promise.all(
    [...alike.values()].map(async (some): Promise<{ ids: number[]; work: SqlWhere; tries: SqlWhere } | null> => {
      const [first] = some
      const groups = first && (await visibleGroups(ctx, first))
      if (!groups) return null
      const ids = some.map((activity) => activity.id)
      const own = oneOf(groups.map((group) => group.id))
      return {
        ids,
        work: sql`(activities.id = ${oneOf(ids)} and (submissions.group_id = ${own} or (submissions.group_id is null and ${await limit(ctx, first, 'submissions.user_id')})))`,
        tries: sql`(activities.id = ${oneOf(ids)} and ${await limit(ctx, first, 'quiz_attempts.user_id')})`,
      }
    }),
  )
  const limited = limits.filter((one) => one !== null)
  if (limited.length > 0) {
    const any = (parts: SqlWhere[]) => sql<SqlBool>`(${sql.join(parts, sql` or `)})`
    const own = await waiting(ctx, any(limited.map((one) => one.work)), any(limited.map((one) => one.tries)))
    for (const id of limited.flatMap((one) => one.ids)) counts.set(id, own.get(id) ?? { submissions: 0, attempts: 0 })
  }

  return activities.flatMap((activity) => {
    const { submissions, attempts } = counts.get(activity.id) ?? { submissions: 0, attempts: 0 }
    if (submissions + attempts === 0) return []
    return [
      {
        ...rowOf(activity, names.get(activity.course_id) ?? ''),
        at: activity.due_at,
        overdue: false,
        note: `${submissions + attempts} to mark`,
        url: `/activities/${activity.id}/${submissions > 0 ? 'submissions' : 'attempts'}`,
        action: 'Grade',
      },
    ]
  })
}
