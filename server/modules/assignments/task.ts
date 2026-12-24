import { type Selectable, sql } from 'kysely'
import { type Activity, type Course, findActivity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { type Group, mine } from '../../core/groups.ts'
import { type OwnDates, ownDates } from '../../core/own-dates.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { isFuture, isPast } from '../../rights/facts.ts'
import * as rights from '../../rights/index.ts'

export type Assignment = Selectable<DB['assignments']>
/** One assignment, with what every question about its work needs. */
export type Task = { activity: Activity; assignment: Assignment; course: Course }

/** 404 for another type of activity, and for a deleted one or a deleted course. */
export async function findTask(ctx: Context, activityId: number): Promise<Task> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'assignment') missing()
  const assignment = await ctx.db.selectFrom('assignments').selectAll().where('activity_id', '=', activityId).executeTakeFirst()
  const course = await ctx.db.selectFrom('courses').selectAll().where('id', '=', activity.course_id).where('deleted_at', 'is', null).executeTakeFirst()
  return { activity, assignment: found(assignment), course: found(course) }
}

/** For the pages of staff. teaches: they may also change the assignment and release marks. */
export async function findStaffTask(ctx: Context, activityId: number): Promise<Task & { teaches: boolean }> {
  const task = await findTask(ctx, activityId)
  rights.allow(await rights.activity.view(ctx, task.activity))
  rights.allow(await rights.course.viewGradebook(ctx, task.course))
  return { ...task, teaches: rights.isYes(await rights.activity.update(ctx, task.activity)) }
}

/** For the pages of teachers: the grading form and the overrides. */
export async function findOwnTask(ctx: Context, activityId: number): Promise<Task> {
  const task = await findTask(ctx, activityId)
  rights.allow(await rights.activity.update(ctx, task.activity))
  return task
}

export const hidesNames = ({ assignment }: Pick<Task, 'assignment'>): boolean => assignment.blind && assignment.revealed_at === null

/** Of somebody's groups, the one whose work is theirs. Who comes into a second group later keeps the work of the first. */
export const teamAmong = (groups: Group[], hasWork: (groupId: number) => boolean): Group | null => groups.find(({ id }) => hasWork(id)) ?? groups[0] ?? null

/** The group this student hands in with, or null when they work alone. */
export async function teamOf(ctx: Context, { activity, assignment }: Task, userId: number): Promise<Group | null> {
  if (!assignment.team_submission) return null
  const groups = await mine(ctx, activity, userId)
  if (groups.length < 2) return groups[0] ?? null
  const work = await ctx.db
    .selectFrom('submissions')
    .select('group_id')
    .where('activity_id', '=', activity.id)
    .where('group_id', '=', oneOf(groups.map(({ id }) => id)))
    .execute()
  return teamAmong(groups, (id) => work.some(({ group_id }) => group_id === id))
}

/** Why this student cannot take part in group work, or null when they can. */
export async function teamProblem(ctx: Context, { activity, assignment }: Task, userId: number): Promise<string | null> {
  if (!assignment.team_submission) return null
  const { length } = await mine(ctx, activity, userId)
  if (length > 1) return 'You are in more than one group for this assignment, so you cannot hand in work. Ask your teacher to correct it.'
  return length === 0 && assignment.team_require_group ? 'You are not in a group, so you cannot hand in work. Ask your teacher to add you to one.' : null
}

export type Marker = { id: number; name: string; role: string }

/** The teachers and assistants of the course. */
export const markersOf = (ctx: Context, { course }: Pick<Task, 'course'>): Promise<Marker[]> =>
  ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .select(['users.id', 'users.name', 'enrolments.role'])
    .where('enrolments.course_id', '=', course.id)
    .where('enrolments.role', 'in', ['teacher', 'assistant'])
    .where(isCurrent())
    .where('users.suspended_at', 'is', null)
    .orderBy('users.name')
    .orderBy('users.id')
    .execute()

/** One student's own dates and attempts: those of the assignment, changed by overrides and moved by an extension. */
export type Dates = OwnDates & { max_attempts: number | null }

export async function datesFor(ctx: Context, { activity, assignment }: Pick<Task, 'activity' | 'assignment'>, userIds: number[]): Promise<(userId: number) => Dates> {
  const dates = await ownDates(ctx, { activityIds: [activity.id] }, userIds)
  // As with the dates: their own override wins, and in several groups the highest number counts.
  const { rows } = await sql<{ user_id: number; most: number }>`
    select user_id, coalesce(max(max_attempts) filter (where own), max(max_attempts)) as most
    from (
      select coalesce(o.user_id, m.user_id) as user_id, o.user_id is not null as own, o.max_attempts
      from assignment_overrides o left join group_members m on m.group_id = o.group_id
      where o.activity_id = ${activity.id} and o.max_attempts is not null
    ) theirs
    where user_id = ${oneOf(userIds)}
    group by user_id`.execute(ctx.db)
  const attempts = new Map(rows.map((row) => [row.user_id, row.most]))
  return (userId) => ({ ...dates(activity, userId), max_attempts: attempts.get(userId) ?? assignment.max_attempts })
}

/** What late is measured against. */
export const deadlineOf = (dates: OwnDates): Date | null => dates.extended_until ?? dates.due_at
export const isClosed = ({ closes_at, extended_until }: OwnDates): boolean => isPast(closes_at) && !isFuture(extended_until)
/** Whether another version may start after this one. */
export const allowsAfter = ({ max_attempts }: Dates, number: number): boolean => max_attempts === null || number < max_attempts
export const isLate = (sentAt: Date | null, dates: OwnDates): boolean => {
  const deadline = deadlineOf(dates)
  return sentAt !== null && deadline !== null && sentAt > deadline
}
