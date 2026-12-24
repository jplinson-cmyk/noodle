import { TRPCError } from '@trpc/server'
import type { FastifyReply } from 'fastify'
import { STATUSES } from '../../../shared/assignments.ts'
import { takesPoints } from '../../../shared/grades.ts'
import { activeForm } from '../../core/advanced-grading.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { cell, line, plain, readCsv } from '../../core/csv.ts'
import { type Cell, sendTable } from '../../core/download.ts'
import { FieldErrors, fieldErrors } from '../../core/errors.ts'
import { type Item, itemFor } from '../../core/gradebook.ts'
import { ofFile } from '../../core/text.ts'
import { time } from '../../core/time.ts'
import { isYes, submission } from '../../rights/index.ts'
import { fingerprint, isFrozen, type Row } from './roster.ts'
import { blank, currentOrNew, mark } from './submissions.ts'
import type { Task } from './task.ts'

/** What somebody typed for one student. print is fingerprint() from when they read the row. */
export type Typed = { points: string; feedback: string; print: string }

/** A rubric or guide works out the mark, so nobody types one while it is in use. */
export const allowsQuick = async (ctx: Context, { activity }: Pick<Task, 'activity'>, item: Item): Promise<boolean> =>
  item.type !== 'value' || (await activeForm(ctx, activity)) === null

/** Browsers and spreadsheets change line endings, which is no edit. */
const unified = (text: string) => text.replaceAll('\r\n', '\n').trim()

/**
 * Saves marks typed into the list or a grading worksheet. One bad row does not stop the others.
 *
 * @param rows fresh from rosterOf() of this marker
 * @param typed by row key, and so are the errors
 */
export async function saveTyped(ctx: PersonContext, task: Task & { teaches: boolean }, rows: Map<string, Row>, typed: [key: string, Typed][]) {
  const item = await itemFor(ctx, task.activity)
  const errors: Record<string, string> = {}
  let saved = 0
  for (const [key, cells] of typed) {
    const row = rows.get(key)
    const error = row ? await saveOne(ctx, task, item, row, cells) : 'This student is not in your list.'
    if (error) errors[key] = error
    else if (error === null) saved++
  }
  return { saved, errors }
}

/** What is wrong with it, null when it was saved, and undefined when nothing was changed. */
async function saveOne(ctx: PersonContext, task: Task & { teaches: boolean }, item: Item, row: Row, cells: Typed): Promise<string | null | undefined> {
  const comments = task.assignment.feedback_comments
  const points = takesPoints(item) ? cells.points.trim() : ''
  const isNumber = /^\d{1,8}(\.\d{1,2})?$/.test(points)
  const samePoints = points === '' ? row.points === null : isNumber && Number(points) === row.points
  if (samePoints && (!comments || unified(cells.feedback) === unified(row.feedback))) return undefined

  if (cells.print !== fingerprint(row)) return 'Somebody else changed this grade meanwhile. Check it and try again.'
  if (!isYes(await submission.mark(ctx, row.work ?? blank(task, row.student.id)))) return 'You cannot mark this student.'
  if (isFrozen(row, item, task.teaches)) return 'This grade is locked, released or changed in the gradebook.'
  if (points !== '' && !isNumber) return 'Enter a number with up to 2 decimals.'
  if (cells.feedback.length > 50_000) return 'This feedback is too long.'

  try {
    await inTransaction(ctx, async (ctx) => {
      const work = row.work ?? (await currentOrNew(ctx, task, row.student.id))
      const only = work.group_id !== null && (await submission.markIsFree(ctx, work)) ? row.student.id : undefined
      await mark(ctx, task, work, points === '' ? null : Number(points), comments ? cells.feedback : null, { only })
    })
    return null
  } catch (error) {
    if (error instanceof TRPCError && error.cause instanceof FieldErrors) return error.message
    throw error
  }
}

/* The offline grading worksheet: a CSV file with one line for each student, filled in elsewhere and brought back. */

/** The first and the last column find the row again. */
const head = ['Identifier', 'Name', 'Status', 'Received', 'Maximum grade', 'Grade', 'Feedback comments', 'Check (do not change)'] as const

export async function worksheetRows(ctx: Context, { max_points }: Item, rows: Iterable<Row>): Promise<Cell[][]> {
  return Promise.all(
    [...rows].map(async (row) => [
      row.key,
      row.name,
      STATUSES[row.status],
      await time.show(ctx, row.sent?.submitted_at ?? null),
      max_points,
      row.points,
      row.feedback,
      fingerprint(row),
    ]),
  )
}

/** The same as sendTable() writes, for the ZIP file with feedback. */
export const worksheetCsv = (rows: Cell[][]): string => `\ufeff${[[...head], ...rows].map((row) => `${line(row.map((value) => cell(String(value ?? ''))))}\n`).join('')}`

export async function sendWorksheet(ctx: Context, reply: FastifyReply, task: Task, rows: Iterable<Row>): Promise<FastifyReply> {
  return sendTable(reply, 'csv', `${task.activity.title} grading`, [...head], await worksheetRows(ctx, await itemFor(ctx, task.activity), rows))
}

export function readWorksheet(bytes: Uint8Array): [key: string, Typed][] {
  const { rows, separator } = readCsv(ofFile(bytes))
  const names = (rows[0] ?? []).map((name) => name.replace(/^['"\s]+|['"\s]+$/g, ''))
  const at = (name: (typeof head)[number]) => names.indexOf(name)
  if (['Identifier', 'Grade', 'Feedback comments', 'Check (do not change)'].some((name) => !names.includes(name))) {
    fieldErrors({ worksheet: 'This is not a grading worksheet. Download one here, fill it in and save it as CSV with commas.' })
  }
  return rows
    .slice(1, 10_001)
    .map((cells): [string, Typed] => {
      // The download puts a quote in front of text that a spreadsheet would run as a formula.
      const read = (name: (typeof head)[number]) => plain((cells[at(name)] ?? '').trim(), separator)
      return [read('Identifier'), { points: read('Grade'), feedback: read('Feedback comments'), print: read('Check (do not change)') }]
    })
    .filter(([key]) => key !== '')
}
