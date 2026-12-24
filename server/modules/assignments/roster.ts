import { createHash, randomInt } from 'node:crypto'
import { type RowStatus, statesFor, type WorkflowState } from '../../../shared/assignments.ts'
import type { Context } from '../../core/context.ts'
import { type Grade, type Item, isLocked, itemFor } from '../../core/gradebook.ts'
import { type Group, groupMode, groupsIn, limit, visibleGroups } from '../../core/groups.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { isPast } from '../../rights/facts.ts'
import { submission } from '../../rights/index.ts'
import { owns, type Version, waitingFeedback, wasReturned } from './submissions.ts'
import { type Dates, datesFor, deadlineOf, hidesNames, isLate, type Task, teamAmong } from './task.ts'

/** One student in the list of staff. Staff learn from it that an unsent draft exists, never what is in it. */
export type Row = {
  /** What the browser sends back to name this student: the user id, or the participant number while names are hidden. */
  key: string
  name: string
  /** Whose work it is: one person, or a whole group in an assignment for groups. */
  unit: string
  student: { id: number; name: string; avatar_file_id: number | null }
  group: Group | null
  current: Version | null
  /** The newest version that was sent. */
  sent: Version | null
  /** The version staff mark. While a returned version is being rewritten that is still the one sent before. */
  work: Version | null
  grade: Grade | null
  dates: Dates
  /** The mark is kept with the work instead of in the gradebook. */
  holds: boolean
  /** The mark staff work with: held back until release, or already in the gradebook. */
  points: number | null
  feedback: string
  markedBy: number | null
  markedAt: Date | null
  state: WorkflowState
  status: RowStatus
  isLate: boolean
  /** No work, no extension left and the deadline has gone. */
  isOverdue: boolean
}

const versionColumns = [
  'id',
  'activity_id',
  'user_id',
  'group_id',
  'number',
  'status',
  'submitted_at',
  'modified_at',
  'extended_until',
  'locked',
  'workflow_state',
  'marker_id',
  'held_points',
  'held_feedback',
  'held_by',
  'created_at',
  'updated_at',
] as const

type Scope = {
  groupId?: number | null
  /** Adds students who left or are suspended in the course, so their work can still be read. */
  left?: boolean
}

/**
 * The students of an assignment the reader may mark, with their newest work and marks, in the order staff see.
 * shortcut: reads the whole course and filters in the program; move the filters to SQL for courses above about 5,000 students.
 */
export async function rosterOf(ctx: Context, task: Task, { groupId = null, left = false }: Scope = {}): Promise<Map<string, Row>> {
  const { activity, assignment, course } = task
  let learners = ctx.db.selectFrom('enrolments').select('user_id').where('course_id', '=', course.id).where('role', '=', 'student')
  if (!left) learners = learners.where(isCurrent())
  const students = await ctx.db
    .selectFrom('users')
    .select(['id', 'name', 'avatar_file_id'])
    .where('id', 'in', learners)
    .where(await limit(ctx, activity, 'users.id', groupId))
    .orderBy('name')
    .orderBy('id')
    .execute()
  const ids = students.map((student) => student.id)

  const teams = assignment.team_submission || groupMode(activity, course) !== 'none' ? await teamsOf(ctx, task, ids) : new Map<number, Group[]>()
  const versions = await ctx.db.selectFrom('submissions').select(versionColumns).where('activity_id', '=', activity.id).orderBy('number', 'desc').execute()
  const byOwner = Map.groupBy(versions, (version) => (version.group_id === null ? `user ${version.user_id}` : `group ${version.group_id}`))
  const { id: itemId } = await itemFor(ctx, activity)
  const grades = await ctx.db.selectFrom('grades').selectAll().where('grade_item_id', '=', itemId).where('user_id', '=', oneOf(ids)).execute()
  const gradeOf = new Map(grades.map((grade) => [grade.user_id, grade]))
  const dates = await datesFor(ctx, task, ids)
  const numbers = hidesNames(task) ? await participantNumbers(ctx, activity.id, ids) : null

  const rows = await Promise.all(
    students.map((student) => {
      const group = teamAmong(teams.get(student.id) ?? [], (id) => assignment.team_submission && byOwner.has(`group ${id}`))
      const unit = assignment.team_submission && group ? `group ${group.id}` : `user ${student.id}`
      const own = byOwner.get(unit) ?? []
      const number = numbers?.get(student.id)
      return rowOf(ctx, {
        key: String(number ?? student.id),
        name: numbers ? `Participant ${number}` : student.name,
        unit,
        student,
        group: numbers ? null : group,
        current: own[0] ?? null,
        sent: own.find((version) => version.status !== 'draft') ?? null,
        grade: gradeOf.get(student.id) ?? null,
        dates: dates(student.id),
      })
    }),
  )
  // Sorted by number, so the order gives nobody away.
  if (numbers) rows.sort((a, b) => Number(a.key) - Number(b.key))
  return new Map(rows.map((row) => [row.key, row]))
}

async function rowOf(ctx: Context, row: Pick<Row, 'key' | 'name' | 'unit' | 'student' | 'group' | 'current' | 'sent' | 'grade' | 'dates'>): Promise<Row> {
  const { current, sent, grade, dates } = row
  const work = sent ?? current
  const holds = work !== null && !(await submission.markIsFree(ctx, work))
  // The gradebook's mark, unless it was given for an earlier version than the one to mark now.
  const own = work === null || (await owns(ctx, work, grade)) ? grade : null
  const points = holds ? work.held_points : (own?.points ?? null)
  const feedback = (holds ? waitingFeedback(work) : own?.feedback) ?? ''
  return {
    ...row,
    work,
    holds,
    points,
    feedback,
    markedBy: holds ? work.held_by : (own?.graded_by ?? null),
    markedAt: points === null && feedback === '' ? null : ((holds ? work.updated_at : own?.updated_at) ?? null),
    state: (work?.workflow_state ?? 'not_marked') as WorkflowState,
    status: statusOf(current, sent),
    isLate: isLate(sent?.submitted_at ?? null, dates),
    isOverdue: sent === null && isPast(deadlineOf(dates)),
  }
}

function statusOf(current: Version | null, sent: Version | null): RowStatus {
  if (wasReturned(current)) return 'returned'
  // The date shows that something was saved: a lock or an extension makes an empty draft without one.
  if (sent === null) return current?.modified_at ? 'draft' : 'not_submitted'
  return sent.status === 'submitted' ? 'to_mark' : 'marked'
}

/** Whether the gradebook, or somebody with more rights, has the last word on this mark. */
export const isFrozen = (row: Row, item: Item, mayRelease: boolean): boolean =>
  !statesFor(mayRelease).includes(row.state) || (!row.holds && (isLocked(item) || row.grade?.locked === true || row.grade?.overridden === true))

/** Changes when anybody saves another mark or comment, so quick grading can notice. */
export const fingerprint = ({ points, feedback }: Pick<Row, 'points' | 'feedback'>): string =>
  createHash('md5')
    .update(`${points ?? ''}|${feedback}`)
    .digest('hex')

/** One row for each piece of work: a group counts once. */
export const oncePerWork = (rows: Iterable<Row>): Row[] => [...new Map([...rows].toReversed().map((row) => [row.unit, row])).values()].toReversed()

/** Each student's groups in this activity. Somebody in two groups is listed with the one the reader may see. */
async function teamsOf(ctx: Context, { activity }: Task, userIds: number[]): Promise<Map<number, Group[]>> {
  const groups = (await visibleGroups(ctx, activity)) ?? (await groupsIn(ctx, activity))
  const rows = await ctx.db
    .selectFrom('group_members')
    .select(['user_id', 'group_id'])
    .where('group_id', '=', oneOf(groups.map((group) => group.id)))
    .where('user_id', '=', oneOf(userIds))
    .execute()
  const members = Map.groupBy(rows, (row) => row.group_id)
  const teams = new Map<number, Group[]>()
  // In the order of the groups, which is by name.
  for (const group of groups) for (const { user_id } of members.get(group.id) ?? []) teams.set(user_id, [...(teams.get(user_id) ?? []), group])
  return teams
}

/** The random number each student gets in an anonymous assignment. Numbers are given once and never change. */
export async function participantNumbers(ctx: Context, activityId: number, userIds: number[]): Promise<Map<number, number>> {
  for (;;) {
    const rows = await ctx.db.selectFrom('assignment_participants').select(['user_id', 'number']).where('activity_id', '=', activityId).execute()
    const numbers = new Map(rows.map((row) => [row.user_id, row.number]))
    const missing = userIds.filter((id) => !numbers.has(id))
    if (missing.length === 0) return numbers
    // Two people who open the page at once may take the same number, so rows that lose are left out and tried again.
    await ctx.db
      .insertInto('assignment_participants')
      .values(missing.map((user_id) => ({ activity_id: activityId, user_id, number: randomInt(1000, 10_000 + 10 * userIds.length) })))
      .onConflict((conflict) => conflict.doNothing())
      .execute()
  }
}
