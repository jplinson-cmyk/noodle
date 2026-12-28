import type { Selectable, Updateable } from 'kysely'
import type { WorkflowState } from '../../../shared/assignments.ts'
import { round, takesPoints } from '../../../shared/grades.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { type FileRow, files } from '../../core/files.ts'
import { type Grade, itemFor, record } from '../../core/gradebook.ts'
import { groupMode, mine } from '../../core/groups.ts'
import { notify } from '../../core/notify.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { hasEnded, submission } from '../../rights/index.ts'
import { received, returned } from './notices.ts'
import { allowsAfter, datesFor, isLate, markersOf, type Task, teamOf } from './task.ts'

/**
 * The only writer of submissions. Callers ask for the right first.
 *
 * A version is a draft until it is sent. Status "marked" means staff have nothing left to do on it: it was marked,
 * returned, or replaced by a newer version.
 *
 * Group work is one row for the whole group: group_id is set and user_id is the member it is filed under.
 */
export type Work = Selectable<DB['submissions']>
/** A version as lists have it, without the text. */
export type Version = Omit<Work, 'body' | 'confirmed_by'>
type Status = 'draft' | 'submitted' | 'marked'

const stop = (message: string): never => fieldErrors({ submission: message })

/** Nothing, when the version is not in one of these states any more. */
const change = (ctx: Context, { id }: Pick<Work, 'id'>, from: Status[], values: Updateable<DB['submissions']>): Promise<Work | undefined> =>
  ctx.db
    .updateTable('submissions')
    .set({ ...values, updated_at: new Date() })
    .where('id', '=', id)
    .where('status', 'in', from)
    .returningAll()
    .executeTakeFirst()

const changeOrStop = async (...how: Parameters<typeof change>): Promise<Work> =>
  (await change(...how)) ?? stop('This work changed while you had it open. Reload the page and try again.')

async function setColumns(ctx: Context, { id }: Pick<Work, 'id'>, values: Updateable<DB['submissions']>): Promise<void> {
  await ctx.db
    .updateTable('submissions')
    .set({ ...values, updated_at: new Date() })
    .where('id', '=', id)
    .execute()
}

/* Reading */

/** Every version of this student's work, newest first. For group work, the group's. */
export async function versionsOf(ctx: Context, task: Task, userId: number): Promise<Work[]> {
  const team = await teamOf(ctx, task, userId)
  const versions = ctx.db.selectFrom('submissions').selectAll().where('activity_id', '=', task.activity.id).orderBy('number', 'desc')
  return (team ? versions.where('group_id', '=', team.id) : versions.where('user_id', '=', userId).where('group_id', 'is', null)).execute()
}

/** The highest version, whatever its status. */
export const currentOf = async (ctx: Context, task: Task, userId: number): Promise<Work | undefined> => (await versionsOf(ctx, task, userId))[0]

export const findWork = async (ctx: Context, id: number): Promise<Work> => found(await ctx.db.selectFrom('submissions').selectAll().where('id', '=', id).executeTakeFirst())

/** What rights are asked about when the student has nothing saved yet. */
export const blank = ({ activity }: Pick<Task, 'activity'>, userId: number) => ({
  activity_id: activity.id,
  user_id: userId,
  group_id: null,
  status: 'draft',
  locked: false,
  workflow_state: 'not_marked',
})

/** Everyone the work and its mark belong to. */
export async function peopleOf(ctx: Context, { course }: Pick<Task, 'course'>, work: Pick<Work, 'user_id' | 'group_id'>): Promise<number[]> {
  if (work.group_id === null) return [work.user_id]
  const rows = await ctx.db
    .selectFrom('enrolments')
    .innerJoin('group_members', 'group_members.user_id', 'enrolments.user_id')
    .select('enrolments.user_id')
    .where('group_members.group_id', '=', work.group_id)
    .where('enrolments.course_id', '=', course.id)
    .where('enrolments.role', '=', 'student')
    .where(isCurrent())
    .orderBy('enrolments.user_id')
    .execute()
  return rows.map((row) => row.user_id)
}

/** Later versions only start as drafts when staff allow another attempt; "send again" is one step. */
export const wasReturned = (current: Pick<Work, 'status' | 'number'> | null | undefined): boolean => current?.status === 'draft' && current.number > 1

/**
 * The feedback that waits for its release. The column also keeps the note of a returned version while it is a draft, and
 * what was said about an older version, see keepFeedback().
 */
export const waitingFeedback = (work: Pick<Work, 'held_by' | 'held_points' | 'held_feedback'>): string | null =>
  work.held_by === null && work.held_points === null ? null : work.held_feedback

/** What staff wrote when they returned the work that led to this version. Noodle 1 kept it in the log. */
export async function returnNote(ctx: Context, version: Pick<Work, 'id' | 'held_by' | 'held_points' | 'held_feedback'>): Promise<string | null> {
  // A mark that waits for its release took the column over. Its feedback is not for the student yet.
  if (version.held_feedback && waitingFeedback(version) === null) return version.held_feedback
  const event = await ctx.db
    .selectFrom('audit_events')
    .select('data')
    .where('name', '=', 'submission.reopened')
    .where('subject_type', '=', 'submission')
    .where('subject_id', '=', version.id)
    .executeTakeFirst()
  return (event?.data as { note?: string } | null | undefined)?.note || null
}

export type Mark = Pick<Grade, 'points' | 'feedback' | 'graded_by' | 'updated_at'>

/** Whether the mark in the gradebook was given for this version, not for an earlier one. */
export async function owns(ctx: Context, version: Version, grade: Grade | null | undefined): Promise<boolean> {
  if (version.number === 1) return true
  if (!grade?.updated_at || !version.submitted_at || !(await submission.markIsFree(ctx, version))) return false
  return grade.updated_at >= version.submitted_at && (version.status === 'marked' || grade.points === null)
}

/**
 * The mark each version was given, by version id: the gradebook's for the version it belongs to, and for older versions
 * the one that was replaced since: the points from the history of the grade, the feedback from the version.
 *
 * @param versions sent ones, newest first
 */
export async function marksOf(ctx: Context, grade: Grade, versions: Version[]): Promise<Map<number, Mark>> {
  const marks = new Map<number, Mark>()
  let owner: Version | undefined
  for (const version of versions) if (!owner && (await owns(ctx, version, grade))) owner = version
  if (!owner) return marks
  marks.set(owner.id, grade)

  const { number, submitted_at } = owner
  const older = versions.filter((version) => version.number < number)
  if (older.length === 0) return marks
  const events = await ctx.db
    .selectFrom('audit_events')
    .select(['data', 'created_at'])
    .where('name', '=', 'grade.changed')
    .where('subject_type', '=', 'grade')
    .where('subject_id', '=', grade.id)
    .orderBy('id')
    .execute()
  type Given = { points?: number | string | null; graded_by?: number | null; feedback?: string | null }
  const history = events.flatMap(({ created_at, data }) => {
    const given = (data as { new?: Given } | null)?.new
    return given && 'graded_by' in given ? [{ ...given, at: created_at }] : []
  })

  let until = submitted_at
  for (const version of older) {
    const { submitted_at: since } = version
    const last = history.findLast(({ at }) => until !== null && at < until && (version.number === 1 || (since !== null && at >= since)))
    until = since
    if (!last) continue
    const said: Record<string, string> = version.held_feedback && waitingFeedback(version) === null ? JSON.parse(version.held_feedback) : {}
    // Older lines of the log have the text itself.
    const feedback = said[grade.user_id] ?? last.feedback ?? null
    const points = last.points == null ? null : Number(last.points)
    if (points !== null || feedback) marks.set(version.id, { points, feedback, graded_by: last.graded_by ?? null, updated_at: last.at })
  }
  return marks
}

/* The student */

/** The row that carries a mark, a lock or an extension for a student who has sent nothing. */
export const currentOrNew = async (ctx: Context, task: Task, userId: number): Promise<Work> => (await currentOf(ctx, task, userId)) ?? firstDraft(ctx, task, userId)

async function firstDraft(ctx: Context, task: Task, userId: number): Promise<Work> {
  const { id: activityId } = task.activity
  const team = await teamOf(ctx, task, userId)
  let owner = userId
  if (team) {
    // Two members who start at once do it one after the other, and the second one finds the row of the first.
    await ctx.db.selectFrom('groups').select('id').where('id', '=', team.id).forNoKeyUpdate().execute()
    const started = await currentOf(ctx, task, userId)
    if (started) return started
    // Filed under the first member who has no row yet.
    const taken = ctx.db.selectFrom('submissions').select('user_id').where('activity_id', '=', activityId)
    const free = await ctx.db
      .selectFrom('group_members')
      .select('user_id')
      .where('group_id', '=', team.id)
      .where('user_id', 'not in', taken)
      .orderBy('user_id')
      .limit(1)
      .executeTakeFirst()
    owner = free?.user_id ?? stop('Your group cannot start this work. Ask your teacher for help.')
  }

  await ctx.db
    .insertInto('submissions')
    .values({ activity_id: activityId, user_id: owner, number: 1, status: 'draft', group_id: team?.id ?? null })
    .onConflict((conflict) => conflict.columns(['activity_id', 'user_id', 'number']).doNothing())
    .execute()
  const draft = await ctx.db
    .selectFrom('submissions')
    .selectAll()
    .where('activity_id', '=', activityId)
    .where('user_id', '=', owner)
    .where('number', '=', 1)
    .executeTakeFirstOrThrow()
  if (draft.group_id === (team?.id ?? null)) return draft
  return stop(team ? 'Somebody else is starting this work right now. Try again.' : 'You cannot start this work. Ask your teacher for help.')
}

export type Handed = { body: string | null; uploads: string[] }

export async function saveDraft(ctx: PersonContext, task: Task, { body, uploads }: Handed): Promise<Work> {
  return inTransaction(ctx, async (ctx) => {
    // Members who already agreed, agreed to the old text, so they are asked again.
    const values = { body, confirmed_by: null, modified_at: new Date() }
    const draft = await changeOrStop(ctx, await currentOrNew(ctx, task, ctx.user.id), ['draft'], values)
    await storeFiles(ctx, task, draft, uploads, 'work')
    return draft
  })
}

/** For assignments without the step "Submit assignment": saving sends the work, and sent work can still be edited. */
export async function saveSent(ctx: PersonContext, task: Task, handed: Handed): Promise<boolean> {
  return inTransaction(ctx, async (ctx) => {
    const current = await currentOf(ctx, task, ctx.user.id)
    if (current) await change(ctx, current, ['submitted'], { status: 'draft' })
    return submit(ctx, task, await saveDraft(ctx, task, handed))
  })
}

/**
 * True when the work is in, also when it was before: a double click does nothing the second time. False while other
 * members of the group still have to agree.
 */
export async function submit(ctx: PersonContext, task: Task, draft: Pick<Work, 'id' | 'user_id' | 'group_id'>): Promise<boolean> {
  return inTransaction(ctx, async (ctx) => {
    const people = await peopleOf(ctx, task, draft)

    if (draft.group_id !== null && task.assignment.team_all_submit) {
      // Locked before reading who agreed, so two members who submit at once both count.
      const row = await ctx.db.selectFrom('submissions').select('confirmed_by').where('id', '=', draft.id).forUpdate().executeTakeFirstOrThrow()
      const agreed = [...new Set([...(row.confirmed_by ?? []), ctx.user.id])]
      await changeOrStop(ctx, draft, ['draft'], { confirmed_by: JSON.stringify(agreed) })
      if (people.some((id) => !agreed.includes(id))) return false
    }

    const sent = await change(ctx, draft, ['draft'], { status: 'submitted', submitted_at: new Date() })
    if (!sent) return true
    await keepFeedback(ctx, task, sent, people)
    await completion.record(ctx, task.activity, people, 'submitted')
    await audit(ctx, 'submission.submitted', { subject: ['submission', sent.id], courseId: task.course.id, data: { number: sent.number } })
    await tellMarkers(ctx, task, sent)
    return true
  })
}

/** Sends a newer version in one step. The old one is kept, but no longer needs marking. */
export async function sendAgain(ctx: PersonContext, task: Task, sent: Work, { body, uploads }: Handed, kept: FileRow[]): Promise<boolean> {
  return inTransaction(ctx, async (ctx) => {
    await checkAttemptsLeft(ctx, task, sent)
    await changeOrStop(ctx, sent, ['submitted'], { status: 'marked' })
    const next = await nextDraft(ctx, sent, { body, extended_until: sent.extended_until, modified_at: new Date() })
    for (const file of kept) await files.copy(ctx, file, ['submission', next.id])
    await storeFiles(ctx, task, next, uploads, 'work')
    return submit(ctx, task, next)
  })
}

/** Empties a draft or, where sent work may be edited, work that is not marked yet. An extension stays. */
export async function removeWork(ctx: Context, task: Task, work: Work): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const empty = { body: null, submitted_at: null, confirmed_by: null, modified_at: null }
    await changeOrStop(ctx, work, ['draft', 'submitted'], { status: 'draft', ...empty })
    await files.remove(ctx, ...(await files.of(ctx, 'submission', work.id, 'work')))
    await forgetSent(ctx, task, work)
  })
}

/** One file of work that may still change. Members of a group who already agreed are asked again. */
export async function removeFile(ctx: Context, work: Work, fileId: number): Promise<void> {
  const file = found((await files.of(ctx, 'submission', work.id, 'work')).find((one) => one.id === fileId))
  await inTransaction(ctx, async (ctx) => {
    await changeOrStop(ctx, work, ['draft', 'submitted'], { confirmed_by: null, modified_at: new Date() })
    await files.remove(ctx, file)
  })
}

/* Staff */

type Marking = {
  /** New files with feedback. */
  uploads?: string[]
  /** For group work: the mark goes to this member alone. */
  only?: number
}

/** points null saves the feedback only. feedback null leaves the feedback as it is. */
export async function mark(ctx: PersonContext, task: Task, work: Version, points: number | null, feedback: string | null, { uploads = [], only }: Marking = {}): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const item = await itemFor(ctx, task.activity)
    // A student without sent work can be marked too, for example with 0. Their draft stays theirs.
    // Feedback alone does not finish the work, unless there are no points to give.
    const finishes = work.status !== 'draft' && (points !== null || !takesPoints(item))
    const latest = finishes ? await closeLatest(ctx, work) : work
    await storeFiles(ctx, task, latest, uploads, 'feedback')

    if (await submission.markIsFree(ctx, latest)) {
      const people = only === undefined ? await peopleOf(ctx, task, latest) : [only]
      await toGradebook(ctx, task, latest, people, points, feedback, ctx.user.id)
      return reopenIfFailed(ctx, task, latest)
    }

    // The gradebook checks this only on release, where a wrong mark would stop everybody's.
    if (points !== null && item.type === 'scale' && !(points >= 1 && Number.isInteger(points))) fieldErrors({ points: 'Choose a word from the scale.' })
    if (points !== null && !(points >= 0 && points <= item.max_points)) fieldErrors({ points: `Enter a mark from 0 to ${item.max_points}.` })
    const before = waitingFeedback(latest)
    const next = {
      held_points: points === null ? null : round(points, 2),
      held_feedback: feedback === null ? before : feedback.trim() || null,
      held_by: ctx.user.id,
    }
    await setColumns(ctx, latest, next)
    await audit(ctx, 'submission.marked', {
      subject: ['submission', latest.id],
      courseId: task.course.id,
      data: {
        old: { held_points: latest.held_points },
        new: { held_points: next.held_points },
        ...(next.held_feedback !== before && { feedback_changed: true }),
      },
    })
  })
}

/** "Released" sends the mark to the gradebook. Going back from it takes the mark out again. */
export async function setState(ctx: PersonContext, task: Task, { id }: Pick<Work, 'id'>, state: WorkflowState): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const work = await ctx.db.selectFrom('submissions').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow()
    if (work.workflow_state === state) return
    const wasFree = work.workflow_state === 'released' && (await submission.markIsFree(ctx, work))
    const next = { ...(wasFree ? await holdAgain(ctx, task, work) : {}), workflow_state: state }
    await setColumns(ctx, work, next)
    await audit(ctx, 'submission.state_changed', {
      subject: ['submission', id],
      courseId: task.course.id,
      data: { old: work.workflow_state, new: state },
    })
    await sendHeldMark(ctx, task, { ...work, ...next })
  })
}

export const allocate = (ctx: Context, work: Pick<Work, 'id'>, markerId: number | null): Promise<void> => setColumns(ctx, work, { marker_id: markerId })

export async function lock(ctx: Context, task: Task, userId: number, locked: boolean): Promise<void> {
  const work = locked ? await currentOrNew(ctx, task, userId) : await currentOf(ctx, task, userId)
  if (work) await setColumns(ctx, work, { locked })
}

/** Null takes the personal deadline away. */
export async function extend(ctx: Context, task: Task, userId: number, until: Date | null): Promise<void> {
  const work = until ? await currentOrNew(ctx, task, userId) : await currentOf(ctx, task, userId)
  if (work) await setColumns(ctx, work, { extended_until: until })
}

/** One way: afterwards staff see names, and marks that waited for this go to the gradebook. */
export async function revealNames(ctx: PersonContext, task: Task): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const { id } = task.activity
    await ctx.db.updateTable('assignments').set({ revealed_at: new Date(), updated_at: new Date() }).where('activity_id', '=', id).execute()
    // The rights remember that the names were hidden.
    ctx.memo.clear()
    await audit(ctx, 'assignment.names_revealed', { subject: ['activity', id], courseId: task.course.id })
    const waiting = await ctx.db
      .selectFrom('submissions')
      .selectAll()
      .where('activity_id', '=', id)
      .where((eb) => eb.or([eb('held_points', 'is not', null), eb('held_feedback', 'is not', null)]))
      .orderBy('id')
      .execute()
    for (const work of waiting) await sendHeldMark(ctx, task, work)
  })
}

/** Allows one more version. A mark that was given stays until it is replaced. */
export async function reopen(ctx: PersonContext, task: Task, work: Version, note: string, until: Date | null = null): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const sent = await closeLatest(ctx, work)
    if (await hasNewer(ctx, sent)) stop('This work was already returned to the student.')
    await checkAttemptsLeft(ctx, task, sent)

    const { body, modified_at } = sent
    const next = await nextDraft(ctx, sent, { body, modified_at, extended_until: until ?? sent.extended_until, held_feedback: note.trim() || null })
    for (const file of await files.of(ctx, 'submission', sent.id, 'work')) await files.copy(ctx, file, ['submission', next.id])
    await audit(ctx, 'submission.reopened', { subject: ['submission', next.id], courseId: task.course.id, data: { number: next.number } })
    await notify(ctx, await peopleOf(ctx, task, sent), returned(task))
  })
}

/** Gives the same version back to its writer to change. */
export async function revertToDraft(ctx: Context, task: Task, work: Version): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await closeLatest(ctx, work)
    await changeOrStop(ctx, work, ['marked'], { status: 'draft', submitted_at: null, confirmed_by: null })
    await audit(ctx, 'submission.reverted', { subject: ['submission', work.id], courseId: task.course.id, data: { number: work.number } })
    await forgetSent(ctx, task, work)
  })
}

/** "Automatically until pass", for marks that were saved before they could be seen. */
export async function reopenFailed(ctx: PersonContext, task: Task): Promise<void> {
  if (task.assignment.reopen !== 'until_pass') return
  const marked = await ctx.db.selectFrom('submissions').selectAll().where('activity_id', '=', task.activity.id).where('status', '=', 'marked').orderBy('id').execute()
  for (const work of marked) await reopenIfFailed(ctx, task, work)
}

/** For "Reset course": deletes everyone's work, not the assignment, its rubric or overrides for groups. */
export async function deleteAll(ctx: Context, activityId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const rows = await ctx.db.selectFrom('submissions').select('id').where('activity_id', '=', activityId).execute()
    const ids = rows.map((row) => row.id)
    for (let from = 0; from < ids.length; from += 1000) {
      const some = ids.slice(from, from + 1000)
      await files.remove(ctx, ...(await files.of(ctx, 'submission', some)))
      await ctx.db.deleteFrom('submission_comments').where('submission_id', '=', oneOf(some)).execute()
      await ctx.db.deleteFrom('grading_results').where('submission_id', '=', oneOf(some)).execute()
      await ctx.db.deleteFrom('submissions').where('id', '=', oneOf(some)).execute()
    }
    await ctx.db.deleteFrom('assignment_participants').where('activity_id', '=', activityId).execute()
    await ctx.db.deleteFrom('assignment_overrides').where('activity_id', '=', activityId).where('user_id', 'is not', null).execute()
    await ctx.db.updateTable('assignments').set({ revealed_at: null }).where('activity_id', '=', activityId).execute()
  })
}

/* Steps of the above */

type Start = Pick<Work, 'body' | 'extended_until' | 'modified_at'> & Partial<Pick<Work, 'held_feedback'>>
const nextDraft = (ctx: Context, { activity_id, user_id, group_id, marker_id, number }: Work, values: Start): Promise<Work> =>
  ctx.db
    .insertInto('submissions')
    .values({ activity_id, user_id, group_id, marker_id, number: number + 1, status: 'draft', ...values })
    .returningAll()
    .executeTakeFirstOrThrow()

/** Other versions of the same work. */
const siblings = (ctx: Context, { activity_id, user_id }: Version) => ctx.db.selectFrom('submissions').where('activity_id', '=', activity_id).where('user_id', '=', user_id)

/**
 * The gradebook has room for one mark, so a mark for this version replaces the feedback on the one before. That one keeps
 * it, as {student id: text}, because the members of a group can have different feedback.
 */
async function keepFeedback(ctx: Context, task: Task, sent: Work, people: number[]): Promise<void> {
  const before = await siblings(ctx, sent).select(['id', 'held_by', 'held_points']).where('number', '<', sent.number).orderBy('number', 'desc').limit(1).executeTakeFirst()
  // A mark that still waits for its release is in the same column.
  if (!before || before.held_by !== null || before.held_points !== null) return
  const { id: itemId } = await itemFor(ctx, task.activity)
  const said = await ctx.db
    .selectFrom('grades')
    .select(['user_id', 'feedback'])
    .where('grade_item_id', '=', itemId)
    .where('user_id', '=', oneOf(people))
    .where('feedback', 'is not', null)
    .execute()
  const texts = Object.fromEntries(said.map((row) => [row.user_id, row.feedback]))
  await setColumns(ctx, before, { held_feedback: said.length === 0 ? null : JSON.stringify(texts) })
}

async function checkAttemptsLeft(ctx: Context, task: Task, { user_id, number }: Work): Promise<void> {
  if (!allowsAfter((await datesFor(ctx, task, [user_id]))(user_id), number)) stop('No attempts are left for this work.')
}

async function hasNewer(ctx: Context, work: Version, sentOnly = false): Promise<boolean> {
  let newer = siblings(ctx, work).select('id').where('number', '>', work.number)
  if (sentOnly) newer = newer.where('status', '!=', 'draft')
  return (await newer.limit(1).executeTakeFirst()) !== undefined
}

/** Changing the row before looking for a newer version locks it, so sending again and marking cannot cross. */
async function closeLatest(ctx: Context, work: Version): Promise<Work> {
  const sent = await changeOrStop(ctx, work, ['submitted', 'marked'], { status: 'marked' })
  if (await hasNewer(ctx, sent, true)) stop('The student has sent a newer version. Open that one instead.')
  return sent
}

async function toGradebook(ctx: Context, task: Task, work: Version, people: number[], points: number | null, feedback: string | null, markerId: number): Promise<void> {
  const item = await itemFor(ctx, task.activity)
  for (const studentId of people) {
    // A marker who also studies in the course never marks themselves through their own group.
    if (work.group_id !== null && studentId === markerId) continue
    const grade = await record(ctx, item, studentId, points, { feedback, markerId })
    // The same mark again for a newer version changes nothing, so the history is told here. See marksOf().
    if (work.submitted_at && grade.updated_at && grade.updated_at < work.submitted_at) {
      const same = { points: grade.points, graded_by: grade.graded_by }
      const data = { student_id: studentId, source: 'activity', old: same, new: same }
      await audit(ctx, 'grade.changed', { subject: ['grade', grade.id], courseId: task.course.id, data })
    }
    // The date tells which version the mark is for.
    await ctx.db.updateTable('grades').set({ updated_at: new Date() }).where('id', '=', grade.id).execute()
  }
}

/** Moves a waiting mark into the gradebook once nothing holds it back any more. */
async function sendHeldMark(ctx: PersonContext, task: Task, work: Version): Promise<void> {
  const feedback = waitingFeedback(work)
  if ((work.held_points === null && feedback === null) || !(await submission.markIsFree(ctx, work))) return
  await toGradebook(ctx, task, work, await peopleOf(ctx, task, work), work.held_points, feedback ?? '', work.held_by ?? ctx.user.id)
  await setColumns(ctx, work, { held_points: null, held_feedback: null, held_by: null })
  await reopenIfFailed(ctx, task, work)
}

/** Takes a mark out of the gradebook, and gives what the work has to keep instead. */
async function holdAgain(ctx: PersonContext, task: Task, work: Work): Promise<Partial<Pick<Work, 'held_points' | 'held_feedback' | 'held_by'>>> {
  const people = await peopleOf(ctx, task, work)
  const { id: itemId } = await itemFor(ctx, task.activity)
  const grade = await ctx.db
    .selectFrom('grades')
    .selectAll()
    .where('grade_item_id', '=', itemId)
    .where('user_id', '=', oneOf(people))
    .orderBy('user_id')
    .limit(1)
    .executeTakeFirst()
  if (!grade || !(await owns(ctx, work, grade))) return {}
  await toGradebook(ctx, task, work, people, null, '', ctx.user.id)
  return { held_points: grade.points, held_feedback: grade.feedback, held_by: grade.graded_by ?? ctx.user.id }
}

async function reopenIfFailed(ctx: PersonContext, task: Task, work: Version): Promise<void> {
  if (task.assignment.reopen !== 'until_pass' || work.status !== 'marked' || hasEnded(task.course)) return
  const item = await itemFor(ctx, task.activity)
  if (item.pass_points === null || !item.is_visible || !(await submission.markIsFree(ctx, work))) return
  const dates = await datesFor(ctx, task, [work.user_id])
  if (!allowsAfter(dates(work.user_id), work.number) || (await hasNewer(ctx, work))) return

  const { best } = await ctx.db
    .selectFrom('grades')
    .select(({ fn }) => fn.max('points').as('best'))
    .where('grade_item_id', '=', item.id)
    .where('user_id', '=', oneOf(await peopleOf(ctx, task, work)))
    .executeTakeFirstOrThrow()
  if (best !== null && best < item.pass_points) await reopen(ctx, task, work, '')
}

/** Undoes "hand in work" for completion when no sent version is left. */
async function forgetSent(ctx: Context, task: Task, work: Version): Promise<void> {
  if (task.activity.completion_rule !== 'submitted') return
  const left = await siblings(ctx, work).select('id').where('status', '!=', 'draft').limit(1).executeTakeFirst()
  if (!left) await completion.forget(ctx, task.activity, await peopleOf(ctx, task, work))
}

async function tellMarkers(ctx: PersonContext, task: Task, sent: Work): Promise<void> {
  const { activity, assignment, course } = task
  if (!assignment.notify_graders && !assignment.notify_late) return
  const late = isLate(sent.submitted_at, (await datesFor(ctx, task, [sent.user_id]))(sent.user_id))
  if (!assignment.notify_graders && !late) return

  const staff = await markersOf(ctx, task)
  const own = staff.filter((marker) => marker.id === sent.marker_id)
  let tell = own.length > 0 ? own : staff
  if (groupMode(activity, course) === 'separate') {
    // An assistant reaches only the groups they are in.
    const theirs = (await mine(ctx, activity, sent.user_id)).map((group) => group.id)
    const rows = await ctx.db.selectFrom('group_members').select('user_id').where('group_id', '=', oneOf(theirs)).execute()
    const inside = new Set(rows.map((row) => row.user_id))
    tell = tell.filter((marker) => marker.role === 'teacher' || inside.has(marker.id))
  }
  const ids = tell.map((marker) => marker.id).filter((id) => id !== sent.user_id)
  await notify(ctx, ids, received(task, late))
}

async function storeFiles(ctx: PersonContext, { course }: Task, { id }: Version, uploads: string[], collection: 'work' | 'feedback'): Promise<void> {
  for (const upload of uploads) await files.store(ctx, { to: ['submission', id], collection, upload, course })
}
