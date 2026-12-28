import { type Selectable, sql } from 'kysely'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { leaveAll } from '../../core/groups.ts'
import { emit } from '../../core/module.ts'
import { type NoticeType, notify } from '../../core/notify.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import type { CourseRole } from '../../rights/index.ts'

/** The only writer of enrolments, apart from when somebody finished. Callers ask for the right first. */

export type Enrolment = Selectable<DB['enrolments']>
type OfCourse = Pick<Course, 'id' | 'title' | 'is_published' | 'starts_at'>

export type EnrolOptions = {
  method?: 'manual' | 'self' | 'cohort'
  /** For a cohort: which of the methods. */
  methodId?: number
  startsAt?: Date | null
  endsAt?: Date | null
}

/**
 * Enrols people, or brings back those who left. Gives the ids of who came in: whoever is listed already is left out, also when two
 * people do this at once. They are told, except the one who does it.
 */
export async function enrol(
  ctx: Context,
  course: OfCourse,
  userIds: number[],
  role: CourseRole,
  { method = 'manual', methodId, startsAt = null, endsAt = null }: EnrolOptions = {},
) {
  return inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const methods = ctx.db.selectFrom('enrolment_methods').select('id').where('course_id', '=', course.id).where('type', '=', method).where('enabled', '=', false)
    const isOff = await methods.$if(methodId !== undefined, (query) => query.where('id', '=', methodId as number)).executeTakeFirst()
    const values = {
      role,
      status: 'active',
      starts_at: startsAt,
      ends_at: endsAt,
      expiry_warned_at: null,
      method,
      method_id: methodId ?? null,
      method_enabled: !isOff,
      enrolled_by: ctx.user?.id ?? null,
      created_at: now,
      updated_at: now,
    }
    const added: number[] = []
    // PostgreSQL takes 65,535 values in one query.
    for (let from = 0; from < userIds.length; from += 1000) {
      const rows = await ctx.db
        .insertInto('enrolments')
        .values(userIds.slice(from, from + 1000).map((user_id) => ({ ...values, course_id: course.id, user_id })))
        .onConflict((listed) =>
          listed
            .columns(['course_id', 'user_id'])
            .doUpdateSet({ ...values, ended_at: null })
            .where('enrolments.ended_at', 'is not', null),
        )
        .returning('user_id')
        .execute()
      added.push(...rows.map((row) => row.user_id))
    }
    if (added.length === 0) return added
    ctx.memo.clear()

    for (const userId of added) await audit(ctx, 'enrolment.added', { subject: ['user', userId], courseId: course.id, data: { role, method } })
    await emit(ctx, 'enrolment.started', { courseId: course.id, userIds: added })
    await tellAdded(
      ctx,
      course,
      added.filter((id) => id !== ctx.user?.id),
      role,
      { at: startsAt },
    )
    return added
  })
}

type Change = Pick<Enrolment, 'status' | 'starts_at' | 'ends_at'>

/** Changes whether and when an enrolment gives access. */
export async function changeEnrolment(ctx: Context, enrolment: Pick<Enrolment, 'id' | 'user_id' | 'course_id'> & Change, change: Change): Promise<void> {
  const time = (moment: Date | null) => moment?.getTime() ?? null
  const newEnd = time(change.ends_at) !== time(enrolment.ends_at)
  if (!newEnd && change.status === enrolment.status && time(change.starts_at) === time(enrolment.starts_at)) return
  await ctx.db
    .updateTable('enrolments')
    // Another end is worth another warning.
    .set({ ...change, ...(newEnd && { expiry_warned_at: null }), updated_at: new Date() })
    .where('id', '=', enrolment.id)
    .execute()
  ctx.memo.clear()
  await audit(ctx, 'enrolment.updated', { subject: ['user', enrolment.user_id], courseId: enrolment.course_id, data: change })
}

export async function changeRole(ctx: Context, enrolment: Pick<Enrolment, 'id' | 'user_id' | 'course_id' | 'role'>, role: CourseRole): Promise<void> {
  if (enrolment.role === role) return
  await ctx.db.updateTable('enrolments').set({ role, updated_at: new Date() }).where('id', '=', enrolment.id).execute()
  ctx.memo.clear()
  await audit(ctx, 'enrolment.role_changed', { subject: ['user', enrolment.user_id], courseId: enrolment.course_id, data: { old: enrolment.role, new: role } })
}

/** People leave the course and its groups. Their work and marks stay. */
export async function endEnrolments(ctx: Context, courseId: number, enrolmentIds: number[]): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const ended = await ctx.db
      .updateTable('enrolments')
      .set({ ended_at: now, updated_at: now })
      .where('course_id', '=', courseId)
      .where('id', '=', oneOf(enrolmentIds))
      .where('ended_at', 'is', null)
      .returning(['user_id', 'role'])
      .execute()
    if (ended.length === 0) return
    ctx.memo.clear()
    const userIds = ended.map((row) => row.user_id)
    await leaveAll(ctx, courseId, userIds)
    for (const { user_id, role } of ended) await audit(ctx, 'enrolment.ended', { subject: ['user', user_id], courseId, data: { role } })
    await emit(ctx, 'enrolment.ended', { courseId, userIds })
  })
}

// ---- Telling people that they are in a course

export const addedNotice: NoticeType = {
  key: 'course.added',
  group: 'Course',
  label: 'Being added to a course',
  /** Not for somebody who left again, and students hear nothing about a draft. */
  still: async (ctx, userIds, { courseId }) =>
    (
      await ctx.db
        .selectFrom('enrolments')
        .innerJoin('courses', 'courses.id', 'enrolments.course_id')
        .select('enrolments.user_id')
        .where('enrolments.course_id', '=', Number(courseId))
        .where('enrolments.user_id', '=', oneOf(userIds))
        .where(isCurrent())
        .where('courses.deleted_at', 'is', null)
        .where((e) => e.or([e('courses.is_published', '=', true), e('enrolments.role', '!=', 'student')]))
        .execute()
    ).map((row) => row.user_id),
}

/** text: the welcome message of a teacher. at: when their enrolment starts, if that is later. Students of a draft hear about it when it is published. */
export async function tellAdded(
  ctx: Context,
  course: OfCourse,
  userIds: number[],
  role: CourseRole,
  { text = null, at = null, once }: { text?: string | null; at?: Date | null; once?: string } = {},
): Promise<void> {
  if (role === 'student' && !course.is_published) return
  const title = `You now have access to ${course.title}`
  const from = Math.max(Date.now(), at?.getTime() ?? 0)
  await notify(ctx, userIds, {
    type: addedNotice.key,
    title,
    body: text,
    // Before a course starts its page is closed to students, so this leads to the list, which has the date.
    url: role === 'student' && course.starts_at !== null && course.starts_at.getTime() > from ? '/courses' : `/courses/${course.id}`,
    courseId: course.id,
    data: { courseId: course.id },
    at: from > Date.now() ? at : null,
    once,
    mail: { subject: title, lines: text ? text.trim().split(/\s*\n\s*/) : [`You have been added to the course "${course.title}".`], button: 'Open the course' },
  })
}

/** Call it when a course is published: students who were added to the draft have not heard yet that they are in. */
export async function tellWaitingStudents(ctx: Context, course: OfCourse): Promise<void> {
  const waiting = await ctx.db
    .selectFrom('enrolments')
    .select('user_id')
    .where('course_id', '=', course.id)
    .where('role', '=', 'student')
    .where(isCurrent())
    .where((e) =>
      e.not(
        e.exists(
          e
            .selectFrom('notifications')
            .select('notifications.id')
            .where('type', '=', addedNotice.key)
            .where('notifiable_type', '=', 'user')
            .whereRef('notifiable_id', '=', 'enrolments.user_id')
            .where(sql<boolean>`data::jsonb @> ${JSON.stringify({ course_id: course.id })}::jsonb`),
        ),
      ),
    )
    .execute()
  await tellAdded(
    ctx,
    course,
    waiting.map((row) => row.user_id),
    'student',
    // Somebody who turned the bell off has no notice to go by.
    { once: `course ${course.id}` },
  )
}
