import type { GradingForm } from '../../../shared/advanced-grading.ts'
import { extensions, gradeText, wordsIn } from '../../../shared/assignments.ts'
import { endingOf } from '../../../shared/files.ts'
import { takesPoints } from '../../../shared/grades.ts'
import { activeForm } from '../../core/advanced-grading.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { type FileRow, files, limitMb, opened } from '../../core/files.ts'
import { type Item, itemFor } from '../../core/gradebook.ts'
import { oneOf } from '../../core/standing.ts'
import { isFuture } from '../../rights/facts.ts'
import { activity as activityRight, allow, canMark, isYes, learnsIn, submission } from '../../rights/index.ts'
import { type CriteriaView, pickedFor, viewOf } from './criteria.ts'
import { teacherLinks } from './header.ts'
import { oncePerWork, rosterOf } from './roster.ts'
import {
  blank,
  currentOf,
  type Handed,
  type Mark,
  marksOf,
  peopleOf,
  removeFile,
  removeWork,
  returnNote,
  saveDraft,
  saveSent,
  sendAgain,
  submit,
  versionsOf,
  type Work,
  wasReturned,
} from './submissions.ts'
import { allowsAfter, type Dates, datesFor, deadlineOf, findTask, isLate, type Task, teamOf, teamProblem } from './task.ts'

/** The assignment part of the activity page: the student's own work, a summary for staff, or both. */

async function findOpenTask(ctx: Context, activityId: number): Promise<Task> {
  const task = await findTask(ctx, activityId)
  allow(await activityRight.view(ctx, task.activity))
  return task
}

export async function home(ctx: PersonContext, activityId: number) {
  const task = await findOpenTask(ctx, activityId)
  return {
    files: (await files.of(ctx, 'activity', activityId, 'content')).map(files.view),
    summary: (await canMark(ctx, task.course)) ? await summaryOf(ctx, task) : null,
    student: (await learnsIn(ctx, task.course)) ? await studentPart(ctx, task) : null,
  }
}

async function summaryOf(ctx: PersonContext, task: Task) {
  const { activity, assignment } = task
  const rows = [...(await rosterOf(ctx, task)).values()]
  const waiting = rows.filter((row) => row.status === 'to_mark')
  const others = [...waiting, ...rows].filter((row) => row.student.id !== ctx.user.id)
  return {
    isVisible: activity.is_visible,
    byGroup: assignment.team_submission,
    students: rows.length,
    // Group work counts once for the whole group.
    submitted: oncePerWork(rows.filter((row) => row.sent !== null)).length,
    toMark: oncePerWork(waiting).length,
    dueAt: activity.due_at,
    remindAt: assignment.remind_at,
    /** Where the button "Grade" goes: the first who waits, or else the first of the list. */
    first: others[0]?.key ?? null,
    /** The page around this one has no tabs for them, because staffLinks() of a type cannot ask who is looking. */
    links: isYes(await activityRight.update(ctx, activity)) ? teacherLinks(task) : [],
  }
}

/* The student */

const versionView = (version: Work, own: FileRow[], dates: Dates) => ({
  id: version.id,
  number: version.number,
  body: version.body,
  files: own.filter((file) => file.attachable_id === version.id && file.collection === 'work').map(files.view),
  submittedAt: version.submitted_at,
  modifiedAt: version.modified_at,
  isLate: isLate(version.submitted_at, dates),
})

async function studentPart(ctx: PersonContext, task: Task) {
  const { activity, assignment, course } = task
  const me = ctx.user.id
  const versions = await versionsOf(ctx, task, me)
  const current = versions[0] ?? null
  const sentOnes = versions.filter((version) => version.status !== 'draft')
  const sent = sentOnes[0] ?? null
  const returned = wasReturned(current)
  const dates = (await datesFor(ctx, task, [me]))(me)
  const item = await itemFor(ctx, activity)
  const form = await activeForm(ctx, activity)
  const grade = await ownGrade(ctx, item)
  const marks = grade ? await marksOf(ctx, grade, sentOnes) : new Map<number, Mark>()

  // Whether the mark of this version is known to the student. Everything below that a hidden mark changes must look the
  // same as before the mark, or it would give the mark away.
  const isMarked = !returned && sent?.status === 'marked' && marks.has(sent.id) && (await submission.markIsFree(ctx, sent))
  const problem = await teamProblem(ctx, task, me)
  const mayWrite = problem === null && isYes(await submission.submit(ctx, blank(task, me)))
  const waits = current !== null && current.status !== 'draft' && !isMarked && !current.locked && mayWrite
  const editsDraft = assignment.require_submit || current === null || current.status === 'draft'

  const own = await files.of(
    ctx,
    'submission',
    versions.map((version) => version.id),
  )
  const names = await namesOf(ctx, assignment.hide_grader ? [] : [...marks.values(), ...(grade ? [grade] : [])].flatMap((mark) => mark.graded_by ?? []))
  const about: About = { ctx, item, form, own, names }

  // A student who sent nothing can be marked too. A returned version has no mark of its own yet.
  const given = returned ? null : sent === null ? grade : (marks.get(sent.id) ?? null)
  const feedback = given ? await feedbackView(about, given, sent ?? current) : null

  return {
    takesText: assignment.accepts_text,
    takesFiles: assignment.accepts_files,
    maxFiles: assignment.max_files,
    /** The lower one of what the assignment and what the site takes. */
    maxMb: Math.min(assignment.max_file_mb ?? Number.POSITIVE_INFINITY, await limitMb(ctx, course)),
    fileTypes: extensions(assignment.file_types),
    wordLimit: assignment.word_limit,
    /** Work is sent with a step of its own, after a draft. */
    hasSubmitStep: assignment.require_submit,
    needsStatement: assignment.require_statement,
    maxAttempts: dates.max_attempts,
    opensAt: isFuture(dates.opens_at) ? dates.opens_at : null,
    deadline: deadlineOf(dates),
    extendedUntil: dates.extended_until,
    team: (await teamOf(ctx, task, me))?.name ?? null,
    teamProblem: problem,
    waitingFor: await waitingFor(ctx, task, current),
    hasAgreed: current?.confirmed_by?.includes(me) ?? false,
    isLocked: current?.locked ?? false,
    canWrite: editsDraft ? mayWrite && isYes(await submission.update(ctx, current ?? blank(task, me))) : waits,
    canSendAgain: assignment.require_submit && waits && allowsAfter(dates, current.number),
    isReturned: returned,
    returnNote: returned && current ? await returnNote(ctx, current) : null,
    isMarked,
    number: current?.number ?? 1,
    draft: current?.status === 'draft' ? versionView(current, own, dates) : null,
    sent: sent ? versionView(sent, own, dates) : null,
    feedback,
    /** "How your work will be graded", until something was picked in it. */
    preview: form?.options.preview && !feedback?.criteria ? viewOf(form, {}, false) : null,
    earlier: await Promise.all(
      (returned ? sentOnes : sentOnes.slice(1)).map(async (version) => {
        const mark = marks.get(version.id)
        return { ...versionView(version, own, dates), feedback: mark ? await feedbackView(about, mark, version) : null }
      }),
    ),
  }
}

/** Their mark or feedback, only once they may see it. */
async function ownGrade(ctx: PersonContext, item: Item) {
  if (!item.is_visible) return null
  const grade = await ctx.db.selectFrom('grades').selectAll().where('grade_item_id', '=', item.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
  return grade && !grade.is_hidden && (grade.points !== null || grade.feedback) ? grade : null
}

type About = { ctx: Context; item: Item; form: GradingForm | null; own: FileRow[]; names: Map<number, string> }
type FeedbackView = {
  grade: string | null
  gradedAt: Date | null
  gradedBy: string | null
  comments: string | null
  files: ReturnType<typeof files.view>[]
  criteria: CriteriaView | null
}

/** What one version was given, as its writer sees it. */
async function feedbackView({ ctx, item, form, own, names }: About, mark: Mark, work: Work | null): Promise<FeedbackView> {
  // Marks held back by the workflow or by hidden names bring their rubric and files along only on release.
  const free = work !== null && (await submission.markIsFree(ctx, work)) ? work : null
  return {
    grade: takesPoints(item) && mark.points !== null ? gradeText(item, mark.points) : null,
    gradedAt: mark.updated_at,
    gradedBy: names.get(mark.graded_by ?? 0) ?? null,
    comments: mark.feedback,
    files: own.filter((file) => file.attachable_id === free?.id && file.collection === 'feedback').map(files.view),
    criteria: free ? await pickedFor(ctx, form, free.id, false) : null,
  }
}

async function namesOf(ctx: Context, userIds: number[]): Promise<Map<number, string>> {
  const rows = await ctx.db.selectFrom('users').select(['id', 'name']).where('id', '=', oneOf(userIds)).execute()
  return new Map(rows.map((row) => [row.id, row.name]))
}

/** Members who still have to submit. Null when nobody has started, so nothing is waiting. */
async function waitingFor(ctx: Context, task: Task, current: Work | null): Promise<string[] | null> {
  const agreed = current?.status === 'draft' ? current.confirmed_by : null
  if (!current || !agreed?.length) return null
  const missing = (await peopleOf(ctx, task, current)).filter((id) => !agreed.includes(id))
  return [...(await namesOf(ctx, missing)).values()].toSorted((a, b) => a.localeCompare(b))
}

/* What the student does */

export type Sending = Handed & { statement: boolean }
const stop = (message: string): never => fieldErrors({ submission: message })

/** The task and their newest version, when they may write now. */
async function toWrite(ctx: PersonContext, activityId: number): Promise<{ task: Task; current: Work | null }> {
  const task = await findOpenTask(ctx, activityId)
  const current = (await currentOf(ctx, task, ctx.user.id)) ?? null
  const empty = blank(task, ctx.user.id)
  if (!task.assignment.require_submit && current?.status === 'marked') {
    // Sent work that can still be edited may have a hidden mark. The answer must not say so.
    allow(await submission.submit(ctx, empty))
    stop('You can no longer change this work.')
  }
  allow(await submission.submit(ctx, current ?? empty))
  const problem = await teamProblem(ctx, task, ctx.user.id)
  return problem ? stop(problem) : { task, current }
}

const savedFiles = async (ctx: Context, work: Work | null): Promise<FileRow[]> => (work ? files.of(ctx, 'submission', work.id, 'work') : [])

/** Without a step of its own to submit, saving sends the work. True when the work is in now. */
export async function save(ctx: PersonContext, activityId: number, input: Sending): Promise<{ isSent: boolean }> {
  const { task, current } = await toWrite(ctx, activityId)
  const sends = !task.assignment.require_submit
  const handed = await checked(ctx, task, input, (await savedFiles(ctx, current)).length, sends)
  if (sends) return { isSent: await saveSent(ctx, task, handed) }
  await saveDraft(ctx, task, handed)
  return { isSent: false }
}

/** What is saved goes in. In a group that can be newer than the page of this person. */
export async function submitSaved(ctx: PersonContext, activityId: number, statement: boolean): Promise<{ isSent: boolean }> {
  const { task, current } = await toWrite(ctx, activityId)
  await checked(ctx, task, { body: current?.body ?? null, uploads: [], statement }, (await savedFiles(ctx, current)).length, true)
  // Without a version there is nothing that checked() lets through.
  return { isSent: await submit(ctx, task, found(current)) }
}

export async function remove(ctx: PersonContext, activityId: number): Promise<void> {
  const { task, current } = await toWrite(ctx, activityId)
  await removeWork(ctx, task, found(current))
}

export async function removeOneFile(ctx: PersonContext, activityId: number, fileId: number): Promise<void> {
  const { current } = await toWrite(ctx, activityId)
  await removeFile(ctx, found(current), fileId)
}

/** @param keep the files of the last version that go along */
export async function sendNewer(ctx: PersonContext, activityId: number, input: Sending & { keep: number[] }): Promise<{ isSent: boolean }> {
  const task = await findOpenTask(ctx, activityId)
  allow(await submission.submit(ctx, blank(task, ctx.user.id)))
  const current = await currentOf(ctx, task, ctx.user.id)
  // Does not say why, because the reason can be a mark that is still hidden.
  if (current?.status !== 'submitted' || current.locked || !task.assignment.require_submit) return stop('You can no longer send a newer version of this work.')

  const saved = task.assignment.accepts_files ? await savedFiles(ctx, current) : []
  const kept = saved.filter((file) => input.keep.includes(file.id))
  const handed = await checked(ctx, task, input, kept.length, true)
  return { isSent: await sendAgain(ctx, task, current, handed, kept) }
}

/** @param kept how many saved files belong to this version already */
async function checked(ctx: PersonContext, { assignment, course }: Task, { body: typed, uploads, statement }: Sending, kept: number, sends: boolean): Promise<Handed> {
  const { accepts_text, accepts_files, max_files, max_file_mb, word_limit } = assignment
  const body = accepts_text && typed?.trim() ? typed : null
  const words = wordsIn(body ?? '')
  if (word_limit !== null && words > word_limit) fieldErrors({ body: `Your text has ${words} words. The limit is ${word_limit}.` })

  if (uploads.length > 0 && !accepts_files) fieldErrors({ uploads: 'This assignment does not take files.' })
  if (uploads.length > 0 && uploads.length + kept > max_files) fieldErrors({ uploads: `You can hand in up to ${max_files} ${max_files === 1 ? 'file' : 'files'}.` })
  const types = extensions(assignment.file_types)
  for (const upload of uploads) {
    const { name, size } = await opened(ctx, upload, { course })
    if (types.length > 0 && !types.includes(endingOf(name))) fieldErrors({ uploads: `${name} cannot be used here. This assignment takes: ${types.join(', ')}.` })
    if (max_file_mb !== null && size > max_file_mb * 1024 ** 2) fieldErrors({ uploads: `${name} is too large. The limit is ${max_file_mb} MB.` })
  }

  if (sends && body === null && kept + uploads.length === 0) {
    if (!accepts_files) fieldErrors({ body: 'Write something before you submit.' })
    fieldErrors(accepts_text ? { body: 'Write something or add a file before you submit.' } : { uploads: 'Add a file before you submit.' })
  }
  if (sends && assignment.require_statement && !statement) fieldErrors({ statement: 'Tick this before you submit.' })
  return { body, uploads }
}
