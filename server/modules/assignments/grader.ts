import type { z } from 'zod'
import type { GradingForm, Picks } from '../../../shared/advanced-grading.ts'
import { type Filter, gradeText, statesFor } from '../../../shared/assignments.ts'
import { takesPoints } from '../../../shared/grades.ts'
import { activeForm, markFrom, results, storePicks } from '../../core/advanced-grading.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing, refuse } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { type Item, itemFor } from '../../core/gradebook.ts'
import { time } from '../../core/time.ts'
import { isFuture, isPast } from '../../rights/facts.ts'
import { allow, hasEnded, isYes, submission } from '../../rights/index.ts'
import { viewOf } from './criteria.ts'
import type { markSchema, targetSchema } from './inputs.ts'
import { filtersFor, matches, personView, statusView, waitingWork } from './list.ts'
import { isFrozen, type Row, rosterOf } from './roster.ts'
import { allocate, blank, currentOrNew, findWork, mark, reopen, returnNote, setState, versionsOf, type Work } from './submissions.ts'
import { allowsAfter, deadlineOf, findStaffTask, hidesNames, isLate, markersOf, type Task } from './task.ts'

/** The page where staff mark one student. */

type Target = z.infer<typeof targetSchema>
type Opened = {
  task: Task & { teaches: boolean }
  rows: Map<string, Row>
  row: Row
  /** The version on the page. Null when the student sent nothing. A draft that is there never gets a name here. */
  work: Work | null
  /** Every sent version, newest first. */
  versions: Work[]
}

async function open(ctx: PersonContext, target: Target): Promise<Opened> {
  const asked = 'submissionId' in target ? await findWork(ctx, target.submissionId) : null
  if (asked?.status === 'draft') missing()
  const task = await findStaffTask(ctx, asked?.activity_id ?? ('activityId' in target ? target.activityId : 0))
  if (asked) {
    // Work of another group does not exist for them.
    allow(await submission.view(ctx, asked))
    allow(await submission.mark(ctx, asked))
  }

  const isAsked = (row: Row) => {
    if ('key' in target) return row.key === target.key
    return asked?.group_id != null ? row.current?.group_id === asked.group_id : row.student.id === asked?.user_id
  }
  let rows = await rosterOf(ctx, task)
  let row = [...rows.values()].find(isAsked)
  if (!row) {
    // They may have left the course. Their work can still be read and marked.
    rows = await rosterOf(ctx, task, { left: true })
    row = found([...rows.values()].find(isAsked))
  }

  const versions = (await versionsOf(ctx, task, row.student.id)).filter((version) => version.status !== 'draft')
  const work = asked ? found(versions.find((version) => version.id === asked.id)) : (versions[0] ?? null)
  allow(await submission.mark(ctx, work ?? row.work ?? blank(task, row.student.id)))
  return { task, rows, row, work, versions }
}

const formFor = async (ctx: Context, { activity }: Task, item: Item): Promise<GradingForm | null> => (item.type === 'value' ? activeForm(ctx, activity) : null)

export async function grader(ctx: PersonContext, { target, show }: { target: Target; show: Filter }) {
  const { task, rows, row, work, versions } = await open(ctx, target)
  const { activity, assignment, course, teaches } = task
  const item = await itemFor(ctx, activity)
  const form = await formFor(ctx, task, item)
  const picked = form ? await results(ctx, form, row.work?.id ?? null) : {}
  const own = await files.of(ctx, 'submission', [...new Set([...versions.map((version) => version.id), ...(row.work ? [row.work.id] : [])])])
  const others = [...rows.values()].filter((other) => other.student.id !== ctx.user.id && (other === row || matches(other, show, ctx.user.id)))
  const place = others.indexOf(row)
  const isReturned = row.status === 'returned'
  const mayAllocate = assignment.allocation && teaches
  const versionView = (version: Work) => ({
    id: version.id,
    number: version.number,
    body: version.body,
    submittedAt: version.submitted_at,
    isLate: isLate(version.submitted_at, row.dates),
    files: own.filter((file) => file.attachable_id === version.id && file.collection === 'work').map(files.view),
  })

  return {
    activity: { id: activity.id, title: activity.title },
    course: { id: course.id, title: course.title },
    student: { ...personView(task, row), ...statusView(row) },
    hidesNames: hidesNames(task),
    /** Who the arrows go through. */
    students: others.map(({ key, name }) => ({ key, name })),
    place,
    filters: filtersFor(task),
    next: nextWork(rows, work, ctx.user.id),

    work: work && versionView(work),
    /** When the student sent a newer version than the one on the page, only that one can be marked. */
    newest: work && versions[0] && versions[0].id !== work.id ? versions[0].id : null,
    others: versions.filter((version) => version.id !== work?.id).map(versionView),
    deadline: deadlineOf(row.dates),
    takesWork: assignment.accepts_text || assignment.accepts_files,

    item: { type: item.type, maxPoints: item.max_points, words: item.words },
    isReleased: !row.holds && item.is_visible,
    frozen: frozenBy(row, item, teaches),
    grade: row.points === null || !takesPoints(item) ? null : gradeText(item, row.points),
    points: row.points,
    feedback: row.feedback,
    givesComments: assignment.feedback_comments,
    givesFiles: assignment.feedback_files,
    feedbackFiles: own.filter((file) => file.attachable_id === row.work?.id && file.collection === 'feedback').map(files.view),
    form: form && { ...viewOf(form, {}, true), takesComments: form.method === 'guide' || form.options.comments, saved: form.comments, keepsMinimum: form.options.keep_minimum },
    picks: Object.fromEntries(Object.values(picked).map((one) => [one.grading_criterion_id, { level: one.grading_level_id, points: one.points, comment: one.comment }])) as Picks,
    /** The teacher chose a rubric or guide that markers cannot use yet. */
    formIsMissing: item.type === 'value' && assignment.grading_method !== 'simple' && !form,

    states: assignment.workflow ? statesFor(teaches) : [],
    state: row.state,
    markers: mayAllocate ? (await markersOf(ctx, task)).map(({ id, name }) => ({ id, name })) : [],
    mayAllocate,
    markerId: mayAllocate ? (row.current?.marker_id ?? null) : null,
    /** The mark can also go to one member alone. While it is held back it belongs to the work of all. */
    canSplit: assignment.team_submission && row.unit.startsWith('group') && !row.holds,

    isReturned,
    returnNote: isReturned && row.current ? await returnNote(ctx, row.current) : null,
    hasAttemptsLeft: work !== null && allowsAfter(row.dates, work.number),
    canReturn: work !== null && isYes(await submission.reopen(ctx, work)),
    isClosed: isPast(row.dates.closes_at),
  }
}

/** Who has the last word on this mark instead of the reader. */
function frozenBy(row: Row, item: Item, teaches: boolean): 'review' | 'gradebook' | null {
  if (!statesFor(teaches).includes(row.state)) return 'review'
  return isFrozen(row, item, teaches) ? 'gradebook' : null
}

/** The work that waits next after this one, starting again from the oldest at the end. */
function nextWork(rows: Map<string, Row>, work: Work | null, viewerId: number): number | null {
  const waiting = waitingWork(rows.values(), viewerId).flatMap((row) => (row.sent && row.sent.id !== work?.id ? [row.sent] : []))
  const isAfter = (other: { id: number; submitted_at: Date | null }) => {
    const apart = (other.submitted_at?.getTime() ?? 0) - (work?.submitted_at?.getTime() ?? 0)
    return apart > 0 || (apart === 0 && other.id > (work?.id ?? 0))
  }
  return ((work && waiting.find(isAfter)) ?? waiting[0])?.id ?? null
}

/** Saves the mark, and gives the work that waits next. seen: what the student sees of the mark now. */
export async function saveMark(ctx: PersonContext, given: z.infer<typeof markSchema>): Promise<{ seen: 'held' | 'shown' | 'hidden'; next: number | null }> {
  const opened = await open(ctx, given.target)
  const { task, row, work: onPage } = opened
  const { assignment, teaches } = task
  const item = await itemFor(ctx, task.activity)
  const form = await formFor(ctx, task, item)
  // The marker saw "No submission", so what came in since is not marked unread.
  if (!('submissionId' in given.target) && row.sent) fieldErrors({ submission: 'The student has sent work meanwhile. Reload the page to read it first.' })

  if (onPage && opened.versions[0]?.id !== onPage.id) fieldErrors({ submission: 'The student has sent a newer version. Open that one instead.' })

  const frozen = isFrozen(row, item, teaches)
  const { points, picks } = frozen ? { points: null, picks: [] } : worked(given, task, item, form)
  const state = assignment.workflow ? given.state : null
  if (!frozen && assignment.workflow && (state === null || !statesFor(teaches).includes(state))) fieldErrors({ state: 'Choose a marking state from the list.' })
  if (given.uploads.length > 0 && !assignment.feedback_files) fieldErrors({ uploads: 'This assignment does not give feedback as files.' })
  const { markerId } = given
  const allocates = markerId !== undefined && assignment.allocation && teaches
  if (allocates && markerId !== null && !(await markersOf(ctx, task)).some((marker) => marker.id === markerId)) fieldErrors({ markerId: 'Choose a marker from the list.' })

  await inTransaction(ctx, async (ctx) => {
    let work = onPage ?? (await currentOrNew(ctx, task, row.student.id))
    if (!frozen) {
      // A mark must be out of the gradebook before it changes, unless it stays released.
      if (state !== null && state !== 'released') {
        await setState(ctx, task, work, state)
        work = await findWork(ctx, work.id)
      }
      // Changing only the state of unmarked work does not mark it.
      if (points !== null || given.feedback.trim() || given.uploads.length > 0 || row.markedAt !== null) {
        const only = work.group_id !== null && !given.wholeGroup && (await submission.markIsFree(ctx, work)) ? row.student.id : undefined
        await mark(ctx, task, work, points, assignment.feedback_comments ? given.feedback : null, { uploads: given.uploads, only })
      }
      await storePicks(ctx, work.id, picks)
      if (state === 'released') await setState(ctx, task, work, state)
    }
    if (allocates) await allocate(ctx, row.current ?? work, markerId)
  })

  ctx.memo.clear()
  const rows = await rosterOf(ctx, task, { left: !opened.rows.has(row.key) })
  const after = rows.get(row.key)
  return { seen: after?.holds ? 'held' : item.is_visible ? 'shown' : 'hidden', next: nextWork(rows, onPage, ctx.user.id) }
}

/** The points: typed, or worked out by the rubric or guide. */
function worked({ points, picks }: Pick<z.infer<typeof markSchema>, 'points' | 'picks'>, { assignment }: Task, item: Item, form: GradingForm | null) {
  if (form) {
    // With the workflow on, an empty rubric is fine: somebody may only want to change the state.
    const isEmpty = Object.values(picks).every((pick) => pick.level == null && pick.points == null)
    if (assignment.workflow && isEmpty) return { points: null, picks: [] }
    const { points, rows } = markFrom(form, picks, item.max_points)
    return { points, picks: rows }
  }
  if (!takesPoints(item)) return { points: null, picks: [] }
  if (points === null) return assignment.workflow ? { points, picks: [] } : fieldErrors({ points: item.type === 'scale' ? 'Choose a grade.' : 'Enter a grade.' })
  if (item.type === 'scale') {
    if (!Number.isInteger(points) || points < 1 || points > item.max_points) fieldErrors({ points: 'Choose a grade from the list.' })
  } else {
    if (points < 0 || points > item.max_points) fieldErrors({ points: `Enter a mark from 0 to ${item.max_points}.` })
    if (Math.abs(points * 100 - Math.round(points * 100)) > 1e-6) fieldErrors({ points: 'Use at most 2 decimals.' })
  }
  return { points, picks: [] }
}

export async function returnWork(ctx: PersonContext, { submissionId, note, until: typed }: { submissionId: number; note: string; until: string | null }): Promise<void> {
  const { task, row, work: asked } = await open(ctx, { submissionId })
  const work = found(asked)
  allow(await submission.reopen(ctx, work))
  const until = await time.toUtc(ctx, typed, 'until')
  if (isPast(until)) fieldErrors({ until: 'Choose a time in the future.' })
  // Without a deadline that is still ahead, "one more try" would be a promise the student cannot use.
  if (isPast(row.dates.closes_at) && !isFuture(until ?? work.extended_until)) fieldErrors({ until: 'The assignment is closed, so choose a new deadline for this student.' })
  if (hasEnded(task.course)) fieldErrors({ until: 'The course has ended, so no more work can be handed in.' })
  await reopen(ctx, task, work, note, until)
}

export async function removeFeedbackFile(ctx: PersonContext, { target, fileId }: { target: Target; fileId: number }): Promise<void> {
  const { task, row, work: onPage } = await open(ctx, target)
  const work = found(onPage ?? row.work)
  if (isFrozen(row, await itemFor(ctx, task.activity), task.teaches)) refuse()
  await files.remove(ctx, found((await files.of(ctx, 'submission', work.id, 'feedback')).find((file) => file.id === fileId)))
}
