import { readFile } from 'node:fs/promises'
import type { z } from 'zod'
import { type Filter, STATUSES, type sortColumns, statesFor } from '../../../shared/assignments.ts'
import { formatGrade, takesPoints } from '../../../shared/grades.ts'
import { renderMarkdown } from '../../../shared/markdown.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing, refuse } from '../../core/errors.ts'
import { files, onDisk, opened } from '../../core/files.ts'
import { itemFor, shown, updateItem } from '../../core/gradebook.ts'
import { choices, groupMode } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { activity as activityRight, allow, submission } from '../../rights/index.ts'
import type { actionSchema, listSchema, scopeSchema } from './inputs.ts'
import { allowsQuick, readWorksheet, saveTyped, type Typed } from './quick-grading.ts'
import { fingerprint, isFrozen, type Row, rosterOf } from './roster.ts'
import { allocate, blank, currentOrNew, extend, lock, reopenFailed, revealNames, revertToDraft, setState } from './submissions.ts'
import { findStaffTask, hidesNames, markersOf, type Task } from './task.ts'

/** Every student in the course with the state of their work. */

export function matches(row: Row, filter: Filter, viewerId: number): boolean {
  switch (filter) {
    case 'draft':
    case 'to_mark':
    case 'returned':
    case 'marked':
      return row.status === filter
    case 'mine':
      return row.status === 'to_mark' && row.current?.marker_id === viewerId
    case 'submitted':
      return row.sent !== null
    // Someone who has to write a new version did hand in before.
    case 'not_submitted':
      return row.sent === null
    case 'extended':
      return row.current?.extended_until != null
    default:
      return true
  }
}

/** "Has an extension" would tell who somebody is while names are hidden. */
export const filtersFor = (task: Task): Filter[] =>
  (['all', 'not_submitted', 'draft', 'submitted', 'to_mark', 'mine', 'extended', 'returned', 'marked'] as const).filter(
    (filter) => (filter !== 'mine' || task.assignment.allocation) && (filter !== 'extended' || !hidesNames(task)),
  )

const picture = ({ student }: Row) => (student.avatar_file_id === null ? null : files.url({ id: student.avatar_file_id }))
/** What the browser gets to name one student. While names are hidden there is nothing in it that leads to a person. */
export const personView = (task: Task, row: Row) => ({ key: row.key, name: row.name, picture: hidesNames(task) ? null : picture(row), group: row.group?.name ?? null })

export const statusView = (row: Row) => ({
  status: row.status,
  /** Marked without sent work, for example with 0. */
  hasMarkOnly: row.sent === null && row.points !== null,
  isLate: row.isLate,
  isOverdue: row.isOverdue,
  isLocked: row.current?.locked ?? false,
})

const firstLetter = (text: string) => (text.normalize('NFKD').match(/\p{L}|\p{N}/u)?.[0] ?? '').toUpperCase()
const lastName = (name: string) => name.trim().split(' ').at(-1) ?? ''
const orders = Object.keys(STATUSES)

type List = z.infer<typeof listSchema>

function pick(task: Task, rows: Row[], list: List, viewerId: number): Row[] {
  const hidden = hidesNames(task)
  const marker = task.assignment.allocation ? list.allocated : ''
  const chosen = rows.filter(
    (row) =>
      matches(row, list.show, viewerId) &&
      (marker === '' || String(row.current?.marker_id ?? 'none') === marker) &&
      (hidden || ((list.first === '' || firstLetter(row.name) === list.first) && (list.last === '' || firstLetter(lastName(row.name)) === list.last))),
  )
  const value: Record<(typeof sortColumns)[number], (row: Row) => number> = {
    // The roster is in the order of names, or of numbers while names are hidden.
    name: (row) => rows.indexOf(row),
    status: (row) => orders.indexOf(row.status),
    received: (row) => row.sent?.submitted_at?.getTime() ?? 0,
    modified: (row) => row.sent?.modified_at?.getTime() ?? 0,
    grade: (row) => row.points ?? -1,
  }
  const by = new Map(chosen.map((row) => [row, value[list.sort](row)]))
  return chosen.toSorted((a, b) => ((by.get(a) ?? 0) - (by.get(b) ?? 0)) * (list.dir === 'desc' ? -1 : 1))
}

/** Work that waits, the oldest first. */
export const waitingWork = (rows: Iterable<Row>, viewerId: number): Row[] =>
  [...rows]
    .filter((row) => row.status === 'to_mark' && row.student.id !== viewerId)
    .toSorted((a, b) => (a.sent?.submitted_at?.getTime() ?? 0) - (b.sent?.submitted_at?.getTime() ?? 0) || (a.sent?.id ?? 0) - (b.sent?.id ?? 0))

export async function list(ctx: PersonContext, input: List) {
  const task = await findStaffTask(ctx, input.activityId)
  const { activity, assignment, course, teaches } = task
  const me = ctx.user.id
  const item = await itemFor(ctx, activity)
  const all = [...(await rosterOf(ctx, task, { groupId: input.group, left: input.left })).values()]
  const chosen = pick(task, all, input, me)
  const perPage = input.perPage ?? Math.max(1, chosen.length)
  // Grading can empty the last page of a filtered list.
  const page = Math.min(input.page, Math.max(1, Math.ceil(chosen.length / perPage)))
  const rows = chosen.slice((page - 1) * perPage, page * perPage)

  const markers = await markersOf(ctx, task)
  const detail = await detailsOf(ctx, rows)
  const quickOff = !(await allowsQuick(ctx, task, item))
  const gradebook = await shown(ctx, course.id)
  const mode = groupMode(activity, course)

  return {
    title: activity.title,
    courseId: course.id,
    teaches,
    hidesNames: hidesNames(task),
    takesText: assignment.accepts_text,
    takesFiles: assignment.accepts_files,
    hasWorkflow: assignment.workflow,
    hasAllocation: assignment.allocation,
    hasWorksheet: assignment.offline_worksheet,
    givesComments: assignment.feedback_comments,
    givesFiles: assignment.feedback_files,
    deadline: activity.due_at ?? activity.closes_at,
    item: { type: item.type, maxPoints: item.max_points, words: item.words },
    isReleased: item.is_visible,
    /** Marks that nobody but staff sees yet. */
    waiting: item.is_visible ? 0 : await marksGiven(ctx, item.id),
    quickOff,
    filters: filtersFor(task),
    states: assignment.workflow ? statesFor(teaches) : [],
    markers: assignment.allocation ? markers.map(({ id, name }) => ({ id, name })) : [],
    groups: {
      mode,
      /** Without a group chosen the list shows the whole course, not only the groups of the reader. */
      everyone: teaches || mode === 'visible',
      options: (await choices(ctx, activity)).map(({ id, name }) => ({ id, name })),
    },
    total: chosen.length,
    page,
    perPage,
    students: all.length,
    toMark: all.filter((row) => row.status === 'to_mark').length,
    hasSent: all.some((row) => row.sent !== null),
    /** Who has waited longest, or else the first one. */
    next: (waitingWork(all, me)[0] ?? all.find((row) => row.student.id !== me))?.key ?? null,
    rows: rows.map((row) => ({
      ...personView(task, row),
      ...statusView(row),
      isMe: row.student.id === me,
      canRevert: canRevert(row),
      hasDeadline: row.dates.due_at !== null || row.dates.closes_at !== null,
      extendedUntil: hidesNames(task) ? null : (row.current?.extended_until ?? null),
      submissionId: row.sent?.id ?? null,
      receivedAt: row.sent?.submitted_at ?? null,
      modifiedAt: row.sent?.modified_at ?? null,
      text: words(detail.text.get(row.sent?.id ?? 0) ?? '', 80),
      files: detail.work.get(row.sent?.id ?? 0) ?? [],
      comments: detail.comments.get(row.sent?.id ?? 0) ?? 0,
      points: takesPoints(item) ? row.points : null,
      feedback: row.feedback,
      feedbackText: words(row.feedback, 100),
      feedbackFiles: detail.feedback.get(row.work?.id ?? 0) ?? [],
      print: fingerprint(row),
      isFrozen: row.student.id === me || isFrozen(row, item, teaches),
      gradedAt: row.markedAt,
      state: row.state,
      marker: markers.find((marker) => marker.id === row.current?.marker_id)?.name ?? null,
      // What the gradebook has: empty while a mark is held back, and different after an override.
      finalGrade: formatGrade(gradebook, item, row.grade?.points ?? null, item.words),
    })),
  }
}

async function marksGiven({ db }: PersonContext, itemId: number): Promise<number> {
  const { count } = await db
    .selectFrom('grades')
    .select(({ fn }) => fn.countAll<number>().as('count'))
    .where('grade_item_id', '=', itemId)
    .where('points', 'is not', null)
    .executeTakeFirstOrThrow()
  return Number(count)
}

/** Texts, files and numbers of comments, for the students on this page only. */
async function detailsOf(ctx: PersonContext, rows: Row[]) {
  const ids = [...new Set(rows.flatMap((row) => [row.sent?.id ?? [], row.work?.id ?? []].flat()))]
  const texts = await ctx.db
    .selectFrom('submissions')
    .select(({ fn, val }) => ['id', fn<string | null>('left', ['body', val(2000)]).as('start')])
    .where('id', '=', oneOf(ids))
    .execute()
  const comments = await ctx.db
    .selectFrom('submission_comments')
    .select(({ fn }) => ['submission_id', fn.countAll<number>().as('count')])
    .where('submission_id', '=', oneOf(ids))
    .groupBy('submission_id')
    .execute()
  const all = await files.of(ctx, 'submission', ids)
  const viewsOf = (collection: string) => {
    const own = Map.groupBy(
      all.filter((file) => file.collection === collection),
      (file) => file.attachable_id,
    )
    return new Map([...own].map(([id, list]) => [id, list.map(files.view)]))
  }
  return {
    text: new Map(texts.map((row) => [row.id, row.start])),
    comments: new Map(comments.map((row) => [row.submission_id, Number(row.count)])),
    work: viewsOf('work'),
    feedback: viewsOf('feedback'),
  }
}

/** The first words of a text, without its formatting. */
function words(text: string, most: number): string {
  const signs: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' }
  const plain = renderMarkdown(text.slice(0, 2000))
    .replace(/<\/?(strong|em|a|code|del)\b[^>]*>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(lt|gt|quot|amp);/g, (sign) => signs[sign] ?? sign)
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > most ? `${plain.slice(0, most).trimEnd()}...` : plain
}

/** Only the newest version can go back, and only while the student has not started another one. */
const canRevert = (row: Row): boolean => row.sent !== null && row.current?.status !== 'draft'

/* What staff do with the students of the list */

/** The rows with these keys, or without keys all of them. Never the person who asks. */
async function chosenRows(ctx: PersonContext, task: Task, { group, left, keys }: z.infer<typeof scopeSchema> & { keys: string[] | null }): Promise<Row[]> {
  const rows = await rosterOf(ctx, task, { groupId: group, left })
  const chosen = keys === null ? [...rows.values()] : keys.flatMap((key) => rows.get(key) ?? [])
  const others = chosen.filter((row) => row.student.id !== ctx.user.id)
  return others.length > 0 ? others : fieldErrors({ bulk: 'Select at least one student.' })
}

export async function apply(ctx: PersonContext, input: z.infer<typeof actionSchema>): Promise<{ done: number; count: number }> {
  const task = await findStaffTask(ctx, input.activityId)
  const { assignment, teaches } = task
  const { action } = input
  const states = statesFor(teaches)

  if (action.do === 'marker') {
    if (!assignment.allocation) missing()
    allow(await activityRight.update(ctx, task.activity))
    const { markerId } = action
    if (markerId !== null && !(await markersOf(ctx, task)).some((marker) => marker.id === markerId)) missing()
  }
  if (action.do === 'state') {
    if (!assignment.workflow) missing()
    if (!states.includes(action.state)) refuse()
  }
  const rows = await chosenRows(ctx, task, input)

  const act = async (ctx: PersonContext, row: Row): Promise<void> => {
    const userId = row.student.id
    if (action.do === 'draft' && row.sent) return revertToDraft(ctx, task, row.sent)
    if (action.do === 'marker') return allocate(ctx, await currentOrNew(ctx, task, userId), action.markerId)
    if (action.do === 'state') return setState(ctx, task, row.work ?? (await currentOrNew(ctx, task, userId)), action.state)
    return lock(ctx, task, userId, action.do === 'lock')
  }
  // A state only somebody with more rights may set is also theirs to leave.
  const isPossible = (row: Row) => (action.do !== 'draft' || canRevert(row)) && (action.do !== 'state' || states.includes(row.state))

  const done = await inTransaction(ctx, async (ctx) => {
    // Group work is one piece of work, so what happened to it counts for every member who was ticked.
    const units = new Map<string, boolean>()
    let done = 0
    for (const row of rows) {
      allow(await submission.mark(ctx, row.work ?? blank(task, row.student.id)))
      if (!units.has(row.unit)) {
        units.set(row.unit, isPossible(row))
        if (isPossible(row)) await act(ctx, row)
      }
      if (units.get(row.unit)) done++
    }
    return done
  })
  return { done, count: rows.length }
}

/** Another deadline for these students. Null goes back to the normal one. */
export async function extendFor(ctx: PersonContext, input: z.infer<typeof scopeSchema> & { keys: string[]; until: string | null }): Promise<{ isSet: boolean }> {
  const task = await findStaffTask(ctx, input.activityId)
  // Choosing who gets more time needs a name.
  if (hidesNames(task)) refuse()
  const rows = await chosenRows(ctx, task, input)
  const until = await time.toUtc(ctx, input.until, 'until')
  for (const row of rows) {
    allow(await submission.extend(ctx, row.current ?? blank(task, row.student.id)))
    const normal = row.dates.due_at ?? row.dates.closes_at
    if (until && normal && until <= normal) fieldErrors({ until: 'Choose a time after the normal deadline.' })
  }
  await inTransaction(ctx, async (ctx) => {
    for (const row of rows) await extend(ctx, task, row.student.id, until)
  })
  return { isSet: until !== null }
}

/** The whole assignment at once. With the marking workflow, each student's state does this instead. */
export async function release(ctx: PersonContext, activityId: number): Promise<void> {
  const task = await findStaffTask(ctx, activityId)
  allow(await activityRight.update(ctx, task.activity))
  if (task.assignment.workflow || hidesNames(task)) refuse()
  await inTransaction(ctx, async (ctx) => {
    await updateItem(ctx, await itemFor(ctx, task.activity), { is_visible: true })
    await reopenFailed(ctx, task)
  })
}

export async function reveal(ctx: PersonContext, activityId: number): Promise<void> {
  const task = await findStaffTask(ctx, activityId)
  allow(await activityRight.update(ctx, task.activity))
  if (!hidesNames(task)) missing()
  await revealNames(ctx, task)
}

/** Marks typed into the list itself. The errors are by row key. */
export async function saveQuick(ctx: PersonContext, { activityId, group, left, typed }: z.infer<typeof scopeSchema> & { typed: Record<string, Typed> }) {
  const task = await findStaffTask(ctx, activityId)
  if (!(await allowsQuick(ctx, task, await itemFor(ctx, task.activity)))) refuse()
  return saveTyped(ctx, task, await rosterOf(ctx, task, { groupId: group, left }), Object.entries(typed))
}

/** What was wrong is in words, because the file has no fields. */
export async function importWorksheet(ctx: PersonContext, { activityId, group, left, upload }: z.infer<typeof scopeSchema> & { upload: string }) {
  const task = await findStaffTask(ctx, activityId)
  if (!task.assignment.offline_worksheet || !(await allowsQuick(ctx, task, await itemFor(ctx, task.activity)))) missing()
  const { path } = await opened(ctx, upload, { only: ['csv', 'txt'], maxKb: 2048, field: 'worksheet' })
  const typed = readWorksheet(await readFile(onDisk(path)))
  const rows = await rosterOf(ctx, task, { groupId: group, left })
  const { saved, errors } = await saveTyped(ctx, task, rows, typed)
  const lines = Object.entries(errors).map(([key, message]) => `${rows.get(key)?.name ?? key}: ${message}`)
  return { saved, errors: lines.slice(0, 20), more: Math.max(0, lines.length - 20) }
}
