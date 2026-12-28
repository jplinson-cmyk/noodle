import { stat } from 'node:fs/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { PersonContext } from '../../core/context.ts'
import { sendZip, startDownload, type ZipEntry } from '../../core/download.ts'
import { missing } from '../../core/errors.ts'
import { files, onDisk } from '../../core/files.ts'
import { itemFor } from '../../core/gradebook.ts'
import { askedFor, asPerson, numberIn } from '../../core/http.ts'
import { oneOf } from '../../core/standing.ts'
import { slug } from '../../core/text.ts'
import { sendWorksheet, worksheetCsv, worksheetRows } from './quick-grading.ts'
import { oncePerWork, type Row, rosterOf } from './roster.ts'
import { findStaffTask } from './task.ts'

export function addresses(app: FastifyInstance): void {
  app.get('/activities/:id/submissions/download', asPerson(downloadWork))
  app.get('/activities/:id/submissions/worksheet', asPerson(downloadWorksheet))
}

const groupIn = (request: FastifyRequest): number | null => {
  const group = askedFor(request, 'group')
  if (group === null) return null
  return /^\d{1,15}$/.test(group) ? Number(group) : missing()
}

const leftIn = (request: FastifyRequest): boolean => askedFor(request, 'left') === '1'

async function downloadWorksheet(ctx: PersonContext, request: FastifyRequest, reply: FastifyReply) {
  const task = await findStaffTask(ctx, numberIn(request))
  if (!task.assignment.offline_worksheet) missing()
  const rows = await rosterOf(ctx, task, { groupId: groupIn(request), left: leftIn(request) })
  await startDownload(ctx, 'worksheet.downloaded', { subject: ['activity', task.activity.id], courseId: task.course.id })
  return sendWorksheet(ctx, reply, task, rows.values())
}

/**
 * One ZIP file with a folder for each student: the sent work, or with ?feedback=1 the feedback files and a list of
 * grades. ?only=3,4 names the students, ?left=1 adds those who left.
 */
async function downloadWork(ctx: PersonContext, request: FastifyRequest, reply: FastifyReply) {
  const task = await findStaffTask(ctx, numberIn(request))
  const feedback = askedFor(request, 'feedback') === '1'
  const only = askedFor(request, 'only')?.split(',')
  // The roster holds only students this person may see, and no names while they are hidden.
  const roster = await rosterOf(ctx, task, { groupId: groupIn(request), left: leftIn(request) })
  const rows = [...roster.values()].filter((row) => (!only || only.includes(row.key)) && (feedback || row.sent !== null))
  if (rows.length === 0) missing()

  await startDownload(ctx, 'submissions.downloaded', { subject: ['activity', task.activity.id], courseId: task.course.id, data: { feedback } })
  const entries = feedback
    ? [{ name: 'grades.csv', content: worksheetCsv(await worksheetRows(ctx, await itemFor(ctx, task.activity), rows)) }, ...(await filesOf(ctx, rows, 'feedback'))]
    : [...(await textsOf(ctx, rows)), ...(await filesOf(ctx, rows, 'work'))]
  return sendZip(reply, `${slug(task.activity.title)}-${feedback ? 'feedback' : 'submissions'}`, entries)
}

/** Group work has one folder for the group, and feedback one for each student. */
const folderOf = (row: Row, collection: 'work' | 'feedback'): string =>
  collection === 'work' && row.sent?.group_id != null && row.group ? `${slug(row.group.name)}-group` : `${slug(row.name)}-${row.key}`

async function textsOf(ctx: PersonContext, rows: Row[]): Promise<ZipEntry[]> {
  const sent = oncePerWork(rows).flatMap((row) => (row.sent ? [{ row, id: row.sent.id }] : []))
  const texts = await ctx.db
    .selectFrom('submissions')
    .select(['id', 'body'])
    .where('id', '=', oneOf(sent.map((one) => one.id)))
    .execute()
  const bodies = new Map(texts.map((text) => [text.id, text.body]))
  return sent.flatMap(({ row, id }) => {
    const content = bodies.get(id)
    return content ? [{ name: `${folderOf(row, 'work')}/online-text.md`, content }] : []
  })
}

async function filesOf(ctx: PersonContext, rows: Row[], collection: 'work' | 'feedback'): Promise<ZipEntry[]> {
  const works = (collection === 'work' ? oncePerWork(rows) : rows).flatMap((row) => {
    const version = collection === 'work' ? row.sent : row.work
    return version ? [{ row, id: version.id }] : []
  })
  const all = Map.groupBy(
    await files.of(
      ctx,
      'submission',
      works.map((work) => work.id),
      collection,
    ),
    (file) => file.attachable_id,
  )
  const entries = works.flatMap(({ row, id }) =>
    // The number keeps two files with one name apart.
    (all.get(id) ?? []).map(async ({ name: original, path }, index): Promise<ZipEntry> => {
      const name = `${folderOf(row, collection)}/${index + 1}-${original}`
      // One lost file must not cost the teacher all the others, nor go unnoticed.
      const isThere = await stat(onDisk(path)).then(
        () => true,
        () => false,
      )
      return isThere ? { name, path } : { name: `${name}-MISSING.txt`, content: `The file "${original}" is no longer on the server.` }
    }),
  )
  return Promise.all(entries)
}
