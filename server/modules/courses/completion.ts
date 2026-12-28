import { isDeepStrictEqual } from 'node:util'
import type { FastifyReply } from 'fastify'
import { type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import { type CompletionCriteria, sectionTitle } from '../../../shared/course.ts'
import type { completionForm } from '../../../shared/courses.ts'
import { type Course, places } from '../../core/activities.ts'
import { allowsSelf, conditions, tracked } from '../../core/completion.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { sendTable, startDownload } from '../../core/download.ts'
import { fieldErrors } from '../../core/errors.ts'
import { studentsWhere } from '../../core/gradebook.ts'
import { contains, slug } from '../../core/text.ts'
import { time } from '../../core/time.ts'
import { currentEnrolments } from '../../rights/index.ts'
import { changeCourse } from './courses.ts'

/** When a course counts as finished, and who has got there. What decides is core/completion.ts. Callers ask for the right first. */

type Form = z.infer<typeof completionForm>

const criteriaOf = (course: Pick<Course, 'completion_criteria'>) => course.completion_criteria as CompletionCriteria | null

// ---- Settings

/** The activities that can be a condition, under their section, in the order of the course. */
async function choices(ctx: Context, course: Course) {
  const [sections, activities, zone] = await Promise.all([
    places(ctx, course.id, 'page'),
    ctx.db
      .selectFrom('activities')
      .select(['id', 'title', 'section_id'])
      .where('course_id', '=', course.id)
      .where('completion_rule', '!=', 'none')
      .where('deleted_at', 'is', null)
      .orderBy('position')
      .orderBy('id')
      .execute(),
    time.zoneOf(ctx),
  ])
  return sections
    .map((section) => ({
      id: section.id,
      title: sectionTitle(section, course, zone, section.parent_title),
      activities: activities.filter((activity) => activity.section_id === section.id).map(({ id, title }) => ({ value: id, label: title })),
    }))
    .filter((section) => section.activities.length > 0)
}

export async function readSettings(ctx: PersonContext, course: Course) {
  const criteria = criteriaOf(course)
  const chosen = criteria?.activities?.ids ?? []
  const [sections, counted, { finished }] = await Promise.all([
    choices(ctx, course),
    chosen.length > 0 ? tracked(ctx, course.id, chosen) : null,
    currentEnrolments(ctx)
      .select((e) => e.fn.countAll<number>().as('finished'))
      .where('enrolments.course_id', '=', course.id)
      .where('enrolments.completed_at', 'is not', null)
      .executeTakeFirstOrThrow(),
  ])
  const known = new Set(sections.flatMap((section) => section.activities.map((activity) => activity.value)))
  const values: Form = {
    match: criteria?.match ?? 'all',
    activityIds: chosen.filter((id) => known.has(id)),
    activityMatch: criteria?.activities?.match ?? 'all',
    dateOn: Boolean(criteria?.date),
    date: criteria?.date ? await time.forInput(ctx, new Date(criteria.date)) : null,
    gradeOn: criteria?.grade != null,
    grade: criteria?.grade ?? null,
    self: criteria?.self ?? false,
  }
  return {
    code: course.code,
    isOn: course.completion_enabled,
    finished,
    sections,
    /** The chosen activities may all have been hidden, or lost their tracking, since. */
    dropped: counted?.length === 0,
    values,
  }
}

/** Whether something is different now, so that students are checked again. */
export async function saveSettings(ctx: PersonContext, course: Course, form: Form): Promise<{ changed: boolean }> {
  const known = new Set((await choices(ctx, course)).flatMap((section) => section.activities.map((activity) => activity.value)))
  if (form.activityIds.some((id) => !known.has(id))) fieldErrors({ activityIds: 'Choose activities from the list.' })
  const date = form.dateOn ? await time.toUtc(ctx, form.date) : null
  const parts: Omit<CompletionCriteria, 'match'> = {
    ...(form.activityIds.length > 0 && { activities: { match: form.activityMatch, ids: [...new Set(form.activityIds)] } }),
    // As Noodle 1 wrote it, so that saving without a change changes nothing.
    ...(date && { date: date.toISOString().replace('.000Z', 'Z') }),
    ...(form.gradeOn && { grade: form.grade }),
    ...(form.self && { self: true }),
  }
  const criteria: CompletionCriteria | null = Object.keys(parts).length > 0 ? { match: form.match, ...parts } : null
  if (isDeepStrictEqual(criteria, criteriaOf(course))) return { changed: false }
  await changeCourse(ctx, course.id, { completion_criteria: criteria })
  return { changed: true }
}

// ---- One student

const ownEnrolment = (ctx: PersonContext, courseId: number) =>
  ctx.db
    .selectFrom('enrolments')
    .select(['completed_at', 'self_completed_at'])
    .where('course_id', '=', courseId)
    .where('user_id', '=', ctx.user.id)
    .where('role', '=', 'student')
    .where('ended_at', 'is', null)
    .executeTakeFirst()

/** Without an enrolment there is nothing to mark: a teacher who tries out the role of a student sees the page without the button. */
const asksSelf = async (ctx: PersonContext, course: Course, enrolment: Awaited<ReturnType<typeof ownEnrolment>>): Promise<boolean> =>
  enrolment?.self_completed_at === null && (await allowsSelf(ctx, course))

export async function readMine(ctx: PersonContext, course: Course) {
  const [enrolment, { labels, met }] = await Promise.all([ownEnrolment(ctx, course.id), conditions(ctx, course, [ctx.user.id])])
  const mine = met.get(ctx.user.id) ?? {}
  return {
    code: course.code,
    completedAt: enrolment?.completed_at ?? null,
    match: criteriaOf(course)?.match ?? 'all',
    parts: Object.entries(labels).map(([key, label]) => ({ key, label, isMet: mine[key as keyof typeof mine] ?? false })),
    asks: await asksSelf(ctx, course, enrolment),
  }
}

/** For the top of the course page. */
export async function readStatus(ctx: PersonContext, course: Course) {
  const enrolment = await ownEnrolment(ctx, course.id)
  return { isFinished: enrolment?.completed_at != null, asks: await asksSelf(ctx, course, enrolment) }
}

// ---- The report

const perPage = 25

/** Students that the reader may see: an assistant with separate groups gets their own. */
const people = async (ctx: Context, course: Course) =>
  ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .where('enrolments.course_id', '=', course.id)
    .where((await studentsWhere(ctx, course, 'users.id')) as ReturnType<typeof sql<SqlBool>>)

const byName = sql`users.name, users.id`

export async function readReport(ctx: PersonContext, course: Course, { search, order, page }: { search: string; order: 'name' | 'completed'; page: number }) {
  let query = await people(ctx, course)
  if (search.trim() !== '') query = query.where(contains<'enrolments' | 'users'>('users.name', search.trim()))
  const [rows, { total }] = await Promise.all([
    query
      .select(['users.id', 'users.name', 'enrolments.completed_at'])
      .orderBy(order === 'completed' ? sql`enrolments.completed_at desc nulls last, ${byName}` : byName)
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
  ])
  const { labels, met } = await conditions(
    ctx,
    course,
    rows.map((row) => row.id),
  )
  const keys = Object.keys(labels) as (keyof typeof labels)[]
  return {
    code: course.code,
    perPage,
    total,
    labels: Object.values(labels),
    students: rows.map(({ id, name, completed_at }) => ({ id, name, completedAt: completed_at, met: keys.map((key) => met.get(id)?.[key] ?? false) })),
  }
}

export async function sendReport(ctx: PersonContext, course: Course, reply: FastifyReply): Promise<FastifyReply> {
  await startDownload(ctx, 'course_completion.downloaded', { subject: ['course', course.id], courseId: course.id })
  const rows = await (await people(ctx, course)).select(['users.id', 'users.name', 'users.email', 'enrolments.completed_at']).orderBy('enrolments.id').execute()
  const { labels, met } = await conditions(
    ctx,
    course,
    rows.map((row) => row.id),
  )
  const keys = Object.keys(labels) as (keyof typeof labels)[]
  return sendTable(
    reply,
    'csv',
    `${slug(course.code) || 'course'}-completion`,
    ['Name', 'Email', ...Object.values(labels), 'Completed on (UTC)'],
    rows.map(({ id, name, email, completed_at }) => [
      name,
      email,
      ...keys.map((key) => (met.get(id)?.[key] ? 'Yes' : 'No')),
      completed_at?.toISOString().slice(0, 16).replace('T', ' ') ?? '',
    ]),
  )
}
