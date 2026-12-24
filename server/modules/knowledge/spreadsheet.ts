import { readFile } from 'node:fs/promises'
import type { FastifyReply } from 'fastify'
import { type EntryRow, entryColumns, entryRow, mostRows } from '../../../shared/knowledge.ts'
import * as completion from '../../core/completion.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { plain, readCsv } from '../../core/csv.ts'
import { sendTable, startDownload } from '../../core/download.ts'
import { fieldErrors } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { ofFile } from '../../core/text.ts'
import { approvedEntries, takenNames, write } from './entries.ts'
import { addCategories, openToTeacher, readCategories } from './glossary.ts'

const yesOrNo = (on: boolean) => (on ? 'yes' : 'no')

/** Approved entries only, because the import approves what it adds. */
export async function sendEntries(ctx: PersonContext, activityId: number, reply: FastifyReply): Promise<FastifyReply> {
  const place = await openToTeacher(ctx, activityId)
  await startDownload(ctx, 'glossary_entries.downloaded', { subject: ['activity', activityId], courseId: place.activity.course_id })
  const { rows, entries } = await approvedEntries(ctx, place)
  return sendTable(
    reply,
    'csv',
    place.activity.title.trim() || 'glossary',
    [...entryColumns],
    entries.map(({ concept, definition, keywords, categories }, index) => {
      const row = rows[index] as (typeof rows)[number]
      return [concept, definition, keywords.join('|'), categories.join('|'), yesOrNo(row.is_linked), yesOrNo(row.is_case_sensitive), yesOrNo(row.is_whole_word)]
    }),
  )
}

/** Adds an entry for each row, in this person's name. If any row has a problem, nothing is added. skipped: concepts the glossary already has. */
export async function importEntries(ctx: PersonContext, activityId: number, upload: string): Promise<{ added: number; skipped: number }> {
  await openToTeacher(ctx, activityId)
  const { path } = await opened(ctx, upload, { only: ['csv', 'txt'], maxKb: 2048, field: 'csv' })
  const { rows, separator } = readCsv(ofFile(await readFile(onDisk(path))))

  return inTransaction(ctx, async (ctx) => {
    const place = await openToTeacher(ctx, activityId, true)
    const values = readRows(rows, separator, place.glossary.auto_links)
    const taken = await takenNames(ctx, activityId)
    const known = new Map((await readCategories(ctx, activityId)).map((one) => [one.name.toLowerCase(), one.id]))

    let added = 0
    for (const { categories, ...entry } of values) {
      if (!place.glossary.allows_duplicates && taken.has(entry.concept.toLowerCase())) continue
      const missing = categories.filter((name) => !known.has(name.toLowerCase()))
      if (missing.length > 0) for (const { id, name } of await addCategories(ctx, activityId, missing)) known.set(name.toLowerCase(), id)
      await write(ctx, place, null, { ...entry, categories: categories.map((name) => known.get(name.toLowerCase()) as number) })
      for (const name of [entry.concept, ...entry.keywords]) taken.add(name.toLowerCase())
      added++
    }
    if (added > 0) await completion.record(ctx, place.activity, ctx.user.id, 'submitted')
    return { added, skipped: values.length - added }
  })
}

const fail = (...problems: string[]) => fieldErrors({ csv: problems.join('\n') })

/** The entries in the file, or what is wrong with it. */
function readRows([head = [], ...rows]: string[][], separator: string, autoLinks: boolean): EntryRow[] {
  if (rows.length === 0 || rows.length > mostRows) fail(`The file needs column names in the first row and between 1 and ${mostRows} entries under them.`)
  const names = head.map((name) => plain(name, separator).trim().toLowerCase())
  if (!names.includes('concept') || !names.includes('definition')) fail('The first row must name the columns "concept" and "definition".')

  const problems: string[] = []
  const entries = rows.flatMap((row, index) => {
    const cell = (name: (typeof entryColumns)[number]) => (names.includes(name) ? plain(row[names.indexOf(name)] ?? '', separator).trim() : '')
    const isYes = (name: (typeof entryColumns)[number], empty: boolean) => (cell(name) === '' ? empty : ['yes', 'true', '1'].includes(cell(name).toLowerCase()))
    const read = entryRow.safeParse({
      concept: cell('concept'),
      definition: cell('definition'),
      keywords: cell('keywords').split('|'),
      categories: cell('categories').split('|'),
      is_linked: isYes('linked', autoLinks),
      is_case_sensitive: isYes('case sensitive', false),
      is_whole_word: isYes('whole words', true),
    })
    if (read.success) return read.data
    // shortcut: readCsv() leaves empty lines out, so they do not count here; use its line numbers once it gives them.
    problems.push(`Row ${index + 2}: ${read.error.issues[0]?.message}`)
    return []
  })
  if (problems.length > 0) fail(...problems.slice(0, 10), ...(problems.length > 10 ? [`And ${problems.length - 10} more rows.`] : []))
  return entries
}
