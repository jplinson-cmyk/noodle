import { sql } from 'kysely'
import { rulesFor } from '../../core/availability.ts'
import type { Context } from '../../core/context.ts'
import { defineJob } from '../../core/jobs.ts'
import { notify } from '../../core/notify.ts'
import { isCurrent, visibleToStudents } from '../../core/standing.ts'
import { due, markingDue } from './notices.ts'
import { datesFor, deadlineOf, findTask, markersOf, type Task } from './task.ts'

/**
 * Students hear once for each deadline about work that is due within 24 hours and not sent yet. Markers hear once when
 * work still waits at the date "Remind me to grade by".
 */
export const remind = defineJob({
  name: 'assignment-due-reminders',
  every: '0 * * * *',
  async run(ctx) {
    await remindStudents(ctx)
    await remindMarkers(ctx)
  },
})

const day = 24 * 3600 * 1000

async function remindStudents(ctx: Context): Promise<void> {
  const now = new Date()
  const until = new Date(now.getTime() + day)
  const rows = await ctx.db
    .selectFrom('activities')
    .select('id')
    .where('type', '=', 'assignment')
    .where(visibleToStudents())
    .where(
      sql<boolean>`(due_at between ${now} and ${until}
        or exists (select from submissions s where s.activity_id = activities.id and s.extended_until between ${now} and ${until})
        or exists (select from assignment_overrides o where o.activity_id = activities.id and o.due_at between ${now} and ${until}))`,
    )
    .orderBy('id')
    .execute()

  for (const { id } of rows) {
    const task = await findTask(ctx, id)
    const students = await studentsWithoutWork(ctx, task)
    const dates = await datesFor(ctx, task, students)
    const rules = await rulesFor(ctx, [task.course.id], students)
    const byDeadline = new Map<number, number[]>()
    for (const student of students) {
      const deadline = deadlineOf(dates(student))?.getTime() ?? 0
      if (deadline < now.getTime() || deadline > until.getTime() || rules.state(task.activity, student) !== 'open') continue
      byDeadline.set(deadline, [...(byDeadline.get(deadline) ?? []), student])
    }
    for (const [deadline, people] of byDeadline) await notify(ctx, people, due(task, new Date(deadline)))
  }
}

/** Active students whose newest version, or that of their group, is not sent. */
async function studentsWithoutWork(ctx: Context, { activity, assignment, course }: Task): Promise<number[]> {
  const rows = await ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .select('users.id')
    .where('enrolments.course_id', '=', course.id)
    .where('enrolments.role', '=', 'student')
    .where(isCurrent())
    .where('users.suspended_at', 'is', null)
    .where(
      sql<boolean>`not exists (
        select from submissions s
        where s.activity_id = ${activity.id} and s.status <> 'draft'
          and case when s.group_id is null or not ${assignment.team_submission} then s.user_id = users.id
            else exists (select from group_members m where m.group_id = s.group_id and m.user_id = users.id) end
          and not exists (
            select from submissions newer
            where newer.activity_id = s.activity_id and newer.user_id = s.user_id and newer.number > s.number))`,
    )
    .orderBy('users.id')
    .execute()
  return rows.map((row) => row.id)
}

async function remindMarkers(ctx: Context): Promise<void> {
  const now = new Date()
  const rows = await ctx.db
    .selectFrom('assignments')
    .innerJoin('activities', 'activities.id', 'assignments.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .select(['activities.id', 'assignments.remind_at'])
    .where('activities.deleted_at', 'is', null)
    .where('courses.deleted_at', 'is', null)
    .where('assignments.remind_at', '>=', new Date(now.getTime() - day))
    .where('assignments.remind_at', '<=', now)
    .orderBy('activities.id')
    .execute()

  for (const { id, remind_at } of rows) {
    const task = await findTask(ctx, id)
    if (remind_at === null || !(await hasWaiting(ctx, task))) continue
    const markers = await markersOf(ctx, task)
    await notify(
      ctx,
      markers.map((marker) => marker.id),
      markingDue(task, remind_at),
    )
  }
}

/** Work of current students that waits to be marked. */
async function hasWaiting(ctx: Context, { activity, course }: Task): Promise<boolean> {
  const learners = ctx.db.selectFrom('enrolments').select('user_id').where('course_id', '=', course.id).where('role', '=', 'student').where(isCurrent())
  const waiting = await ctx.db
    .selectFrom('submissions')
    .select('id')
    .where('activity_id', '=', activity.id)
    .where('status', '=', 'submitted')
    .where((eb) => eb.or([eb('group_id', 'is not', null), eb('user_id', 'in', learners)]))
    .limit(1)
    .executeTakeFirst()
  return waiting !== undefined
}
