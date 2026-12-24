import { readFile } from 'node:fs/promises'
import type { FastifyReply } from 'fastify'
import { cellOf, fromCell, isFile, mostRows, type RecordField, readAnswer } from '../../../shared/records.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { plain, readCsv } from '../../core/csv.ts'
import { type Cell, sendTable, startDownload } from '../../core/download.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { choices } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { ofFile } from '../../core/text.ts'
import { me } from '../../rights/facts.ts'
import { groupFor, openToStaff, settle } from './database.ts'
import { type NewAnswer, visible, writeAnswers } from './entries.ts'

const minute = (moment: Date | null) => moment?.toISOString().slice(0, 16).replace('T', ' ')

/** The entries this person may see, for teachers and assistants. The same column names work in an import. */
export async function sendEntries(ctx: PersonContext, activityId: number, group: number | null, reply: FastifyReply): Promise<FastifyReply> {
  const place = await openToStaff(ctx, activityId)
  const { activity, fields } = place
  if (group !== null && !(await choices(ctx, activity)).some((one) => one.id === group)) missing()
  const entries = await visible(ctx, place, group)
  await startDownload(ctx, 'database_entries.downloaded', { subject: ['activity', activityId], courseId: activity.course_id })

  const records = await entries
    .innerJoin('users', 'users.id', 'records.user_id')
    .select(['records.id', 'users.name', 'users.email', 'records.created_at', 'records.updated_at', 'is_approved'])
    .orderBy('records.id')
    .execute()
  const ids = records.map((record) => record.id)
  const [values, files] = await Promise.all([
    ctx.db.selectFrom('record_values').select(['record_id', 'record_field_id', 'value']).where('record_id', '=', oneOf(ids)).execute(),
    ctx.db.selectFrom('files').select(['id', 'name']).where('attachable_type', '=', 'record').where('attachable_id', '=', oneOf(ids)).execute(),
  ])
  const answers = new Map(values.map((one) => [`${one.record_id} ${one.record_field_id}`, one.value]))
  const names = new Map(files.map((file) => [String(file.id), file.name]))
  const cell = (field: RecordField, value: string | undefined): Cell => {
    if (value === undefined) return ''
    if (isFile(field)) return names.get(value) ?? ''
    // A number needs no quote in front of its minus.
    return field.type === 'number' && String(Number(value)) === value ? Number(value) : cellOf(field, value)
  }

  return sendTable(
    reply,
    'csv',
    `${activity.title.trim() || 'database'} entries`,
    [...fields.map((field) => field.name), 'Added by', 'Email', 'Added (UTC)', 'Changed (UTC)', 'Approved'],
    records.map((record) => [
      ...fields.map((field) => cell(field, answers.get(`${record.id} ${field.id}`))),
      record.name,
      record.email,
      minute(record.created_at),
      minute(record.updated_at),
      record.is_approved ? 'Yes' : 'No',
    ]),
  )
}

/** Adds one entry for each row, in this person's name. If any row has a problem, nothing is added. Answers with the number of new entries. */
export async function importEntries(ctx: PersonContext, activityId: number, upload: string, group: number | null): Promise<number> {
  await openToStaff(ctx, activityId)
  const { path } = await opened(ctx, upload, { only: ['csv', 'txt'], maxKb: 2048, field: 'csv' })
  const { rows, separator } = readCsv(ofFile(await readFile(onDisk(path))))

  return inTransaction(ctx, async (ctx) => {
    const place = await openToStaff(ctx, activityId, true)
    const group_id = await groupFor(ctx, place, null, group)
    const entries = readRows(place.fields, rows, separator)
    const now = new Date()
    const records = await ctx.db
      .insertInto('records')
      .values(entries.map(() => ({ activity_id: activityId, user_id: me(ctx), group_id, is_approved: true, created_at: now, updated_at: now })))
      .returning('id')
      .execute()
    await writeAnswers(
      ctx,
      entries.flatMap((answers, index) => answers.map((answer) => ({ ...answer, record_id: (records[index] as { id: number }).id }))),
    )
    await settle(ctx, place, [me(ctx)])
    return entries.length
  })
}

type Answers = Omit<NewAnswer, 'record_id'>[]
const fail = (...problems: string[]) => fieldErrors({ csv: problems.join('\n') })

/** The answers of each row, or what is wrong with the file. */
function readRows(fields: RecordField[], [head = [], ...rows]: string[][], separator: string): Answers[] {
  const names = head.map((name) => plain(name, separator).trim().toLowerCase())
  const columns: { at: number; field: RecordField }[] = []
  for (const field of fields) {
    if (isFile(field)) continue
    const at = names.indexOf(field.name.toLowerCase())
    if (at >= 0) columns.push({ at, field })
    else if (field.is_required) fail(`The file has no column "${field.name}", and that field is required.`)
  }
  if (columns.length === 0) fail('No column has the name of a field. Write the field names in the first row.')
  if (rows.length === 0) fail('The file has no rows under the column names.')
  if (rows.length > mostRows) fail(`Import at most ${mostRows} rows at a time.`)

  const problems: string[] = []
  const entries = rows.map((row, index) => {
    const answers: Answers = []
    for (const { at, field } of columns) {
      const read = readAnswer(field, fromCell(field, plain(row[at] ?? '', separator)))
      if ('problem' in read) {
        // shortcut: readCsv() leaves empty lines out, so they do not count here; use its line numbers once it gives them.
        problems.push(`Row ${index + 2}: ${read.problem}`)
        break
      }
      if (read.value !== null) answers.push({ record_field_id: field.id, value: read.value })
    }
    return answers
  })
  if (problems.length > 0) fail(...problems.slice(0, 10), ...(problems.length > 10 ? [`And ${problems.length - 10} more rows.`] : []))
  return entries
}
