import type { ResetForm } from '../../../shared/courses.ts'
import { type Activity, activityTypes, type Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { forget } from '../../core/availability.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { log } from '../../core/log.ts'
import { all } from '../../core/module.ts'
import { time } from '../../core/time.ts'
import { currentEnrolments } from '../../rights/index.ts'
import { endEnrolments } from '../people/enrolments.ts'
import { changeCourse } from './courses.ts'

/** Empties a course for a new group of students. Its sections, activities and teachers stay. Callers ask for the right first. */

/** The kinds of activity in this course that can delete the work of people. */
async function kinds(ctx: Context, courseId: number) {
  const used = await ctx.db.selectFrom('activities').select('type').distinct().where('course_id', '=', courseId).where('deleted_at', 'is', null).execute()
  // What a type gets when it gives no reset() of its own does nothing, and asks for nothing either.
  return [...activityTypes().values()].filter((type) => type.reset.length > 0 && used.some((row) => row.type === type.key))
}

export async function readReset(ctx: PersonContext, course: Course) {
  const [types, { students }] = await Promise.all([
    kinds(ctx, course.id),
    currentEnrolments(ctx)
      .select((e) => e.fn.countAll<number>().as('students'))
      .where('enrolments.course_id', '=', course.id)
      .where('enrolments.role', '=', 'student')
      .executeTakeFirstOrThrow(),
  ])
  return {
    code: course.code,
    title: course.title,
    students,
    types: types.map((type) => ({ value: type.key, label: type.label })),
    parts: all('resets').map(({ key, label }) => ({ value: key, label })),
  }
}

async function datesOf(ctx: PersonContext, course: Course, form: ResetForm): Promise<Partial<Pick<Course, 'starts_at' | 'ends_at'>>> {
  const [starts_at, ends_at] = [await time.toUtc(ctx, form.starts_at, 'starts_at'), await time.toUtc(ctx, form.ends_at, 'ends_at')]
  // An empty one stays as it is.
  const dates = { ...(starts_at && { starts_at }), ...(ends_at && { ends_at }) }
  const next = { ...course, ...dates }
  if (Object.keys(dates).length > 0 && next.starts_at && next.ends_at && next.ends_at <= next.starts_at) {
    fieldErrors({ ends_at: `The course must end after it starts, and it would end on ${await time.show(ctx, next.ends_at)}.` })
  }
  return dates
}

/** Before somebody is asked whether they are sure. */
export async function checkReset(ctx: PersonContext, course: Course, form: ResetForm): Promise<void> {
  await datesOf(ctx, course, form)
}

type Step = [label: string, work: (ctx: Context) => Promise<unknown>]

export async function runReset(ctx: PersonContext, course: Course, form: ResetForm, confirmation: string): Promise<{ label: string; done: boolean }[]> {
  const dates = await datesOf(ctx, course, form)
  if (confirmation !== course.code) fieldErrors({ confirmation: 'Type the course short name exactly as shown.' })

  const steps: Step[] = [
    ...(Object.keys(dates).length > 0 ? [['Course dates', (ctx) => changeCourse(ctx, course.id, dates)] satisfies Step] : []),
    ...(form.events
      ? [['Course events', (ctx) => ctx.db.deleteFrom('calendar_events').where('course_id', '=', course.id).where('type', '=', 'course').execute()] satisfies Step]
      : []),
    ...(await kinds(ctx, course.id))
      .filter((type) => form.types.includes(type.key))
      .map(
        (type): Step => [
          type.label,
          async (ctx) => {
            for (const activity of await activitiesOf(ctx, course.id, type.key)) await type.reset(ctx, activity)
          },
        ],
      ),
    ...all('resets')
      .filter((part) => form.parts.includes(part.key))
      .map((part): Step => [part.label, (ctx) => part.run(ctx, course)]),
    ...(form.roles.length > 0 ? [['Enrolments', (ctx) => unenrol(ctx, course.id, form.roles)] satisfies Step] : []),
  ]

  const result: { label: string; done: boolean }[] = []
  for (const [label, work] of steps) {
    try {
      await inTransaction(ctx, work)
      result.push({ label, done: true })
    } catch (error) {
      // The other steps still run, and the page names this one.
      log.error(`Resetting a course: "${label}" did not work.`, { error, course: course.id })
      result.push({ label, done: false })
    }
  }
  forget(ctx)
  await audit(ctx, 'course.reset', { subject: ['course', course.id], courseId: course.id, data: { steps: Object.fromEntries(result.map(({ label, done }) => [label, done])) } })
  return result
}

const activitiesOf = (ctx: Context, courseId: number, type: string): Promise<Activity[]> =>
  ctx.db.selectFrom('activities').selectAll().where('course_id', '=', courseId).where('type', '=', type).where('deleted_at', 'is', null).execute()

async function unenrol(ctx: Context, courseId: number, roles: ResetForm['roles']): Promise<void> {
  const rows = await ctx.db.selectFrom('enrolments').select('id').where('course_id', '=', courseId).where('role', 'in', roles).where('ended_at', 'is', null).execute()
  await endEnrolments(
    ctx,
    courseId,
    rows.map((row) => row.id),
  )
}
