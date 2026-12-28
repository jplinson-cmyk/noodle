import { once } from 'node:events'
import { createReadStream, type ReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { ZipEntry } from 'node:zlib'
import { sql } from 'kysely'
import type { BackupOptions } from '../../../shared/backups.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { onDisk } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import { type FileRow, type Manifest, writeZip } from './archive.ts'
import { gradeTables, isJson, kindOf, type Table, tablesOf } from './tables.ts'

/**
 * Writes one course to a new zip. Passwords, join keys and tool secrets are never in it, and neither are deleted sections and activities.
 *
 * shortcut: the numbers of all rows of the course are in memory at once; join the tables instead when a course has tens of millions of them.
 */
export async function writeCourse(ctx: Context, courseId: number, to: string, options: BackupOptions): Promise<void> {
  try {
    await inTransaction(ctx, async (ctx) => {
      // One moment in time, although people keep working.
      await sql`set transaction isolation level repeatable read`.execute(ctx.db)
      await writeZip(to, parts(ctx, courseId, options))
    })
  } catch (error) {
    await rm(to, { force: true })
    throw error
  }
}

async function* parts(ctx: Context, courseId: number, options: BackupOptions): AsyncGenerator<ZipEntry> {
  const course = found(await ctx.db.selectFrom('courses').select(['title', 'code']).where('id', '=', courseId).executeTakeFirst())
  /** What was written, for finding the rows that hang on it. */
  const written = new Map<string, number[]>()
  const people = new Set<number>()

  for (const table of await tablesOf(ctx, options.people)) {
    if (options.grades || !gradeTables.includes(table.name)) yield jsonl(table.name, rowsOf(ctx, table, courseId, options, written, people))
  }
  if (options.people) yield jsonl('users', peopleRows(ctx, [...people]))
  if (options.files) {
    const kept: FileRow[] = []
    for await (const { path, ...file } of fileRows(ctx, written)) {
      const content = await openFile(onDisk(path))
      // Lost before this backup. That is no reason to go without the rest.
      if (!content) continue
      kept.push(options.people ? file : { ...file, uploaded_by: null })
      yield ZipEntry.createStream(`files/${file.id}`, content, { method: 'store' })
    }
    yield jsonl('files', [kept])
  }

  const manifest: Manifest = {
    format: 'noodle-course',
    version: 1,
    title: course.title,
    code: course.code,
    created_at: `${new Date().toISOString().slice(0, 19)}Z`,
    people: options.people,
    files: options.files,
    grades: options.people && options.grades,
    sections: written.get('sections')?.length ?? 0,
    activities: written.get('activities')?.length ?? 0,
  }
  yield await ZipEntry.create('manifest.json', Buffer.from(JSON.stringify(manifest)))
}

function jsonl(table: string, rows: AsyncIterable<FileRow[]> | Iterable<FileRow[]>): ZipEntry {
  async function* lines() {
    for await (const some of rows) if (some.length > 0) yield Buffer.from(some.map((row) => `${JSON.stringify(row)}\n`).join(''))
  }
  return ZipEntry.createStream(`data/${table}.jsonl`, lines())
}

async function openFile(path: string): Promise<ReadStream | null> {
  const file = createReadStream(path)
  try {
    await once(file, 'open')
    return file
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return null
  }
}

const at500 = <One>(list: One[]): One[][] => Array.from({ length: Math.ceil(list.length / 500) }, (_, i) => list.slice(i * 500, i * 500 + 500))

async function* rowsOf(ctx: Context, table: Table, courseId: number, options: BackupOptions, written: Map<string, number[]>, people: Set<number>): AsyncGenerator<FileRow[]> {
  const { name, columns, links } = table
  const ids: number[] = []
  const persons = [...links].filter(([, target]) => target === 'users').map(([column]) => column)
  // Dates and lists as the text that the database has.
  const chosen = sql.join([...columns].map(([column, { type }]) => (isJson(type) || type.startsWith('timestamp') ? sql`t.${sql.ref(column)}::text` : sql`t.${sql.ref(column)}`)))

  const own = ownRows(name, courseId)
  for (const above of own ? [[]] : at500(written.get(table.parent?.[0] ?? '') ?? [])) {
    const where = own ?? sql`t.${sql.ref(table.parent?.[1] ?? '')} = ${oneOf(above)} ${name === 'activities' ? sql`and t.deleted_at is null` : sql``}`
    // Piece by piece: a course can have more of them than fit into the memory.
    await sql`declare backup_rows no scroll cursor for select ${chosen} from ${sql.table(name)} t where ${where} ${columns.has('id') ? sql`order by t.id` : sql``}`.execute(ctx.db)
    for (;;) {
      const { rows } = await sql<FileRow>`fetch 500 from backup_rows`.execute(ctx.db)
      if (rows.length === 0) break
      for (const row of rows) {
        for (const column of persons) {
          if (!options.people) row[column] = null
          else if (row[column] !== null) people.add(row[column] as number)
        }
        if (name === 'submissions' && !options.grades) {
          Object.assign(row, { held_points: null, held_feedback: null, held_by: null, workflow_state: 'not_marked', status: row.status === 'marked' ? 'submitted' : row.status })
        }
        if (columns.has('id')) ids.push(row.id as number)
      }
      yield rows
    }
    await sql`close backup_rows`.execute(ctx.db)
  }
  if (columns.has('id')) written.set(name, ids)
}

/**
 * The rows that are not simply those of what was written before. Scales and tools of the whole site come along when the course uses
 * them, and become its own on the way back.
 */
function ownRows(table: string, id: number) {
  switch (table) {
    case 'courses':
      return sql`t.id = ${id}`
    case 'sections':
      return sql`t.course_id = ${id} and t.deleted_at is null and (t.parent_activity_id is null
        or t.parent_activity_id in (select a.id from activities a where a.course_id = ${id} and a.deleted_at is null))`
    case 'grade_items':
      return sql`t.course_id = ${id} and t.deleted_at is null`
    case 'calendar_events':
      return sql`t.course_id = ${id} and t.type = 'course'`
    case 'scales':
      return sql`(t.course_id = ${id} or t.id in (select scale_id from grade_items where course_id = ${id}) or t.id in (select scale_id from outcomes where course_id = ${id}))`
    case 'lti_tools':
      return sql`t.id in (select l.lti_tool_id from lti_activities l join activities a on a.id = l.activity_id where a.course_id = ${id} and a.deleted_at is null)`
    default:
      return null
  }
}

/** Only what is needed to recognise somebody. */
async function* peopleRows(ctx: Context, ids: number[]): AsyncGenerator<FileRow[]> {
  for (const some of at500(ids)) {
    yield await ctx.db.selectFrom('users').select(['id', 'name', 'email']).where('id', '=', oneOf(some)).where('erased_at', 'is', null).execute()
  }
}

async function* fileRows(ctx: Context, written: Map<string, number[]>) {
  for (const [table, ids] of written) {
    for (const some of at500(ids)) {
      yield* await ctx.db
        .selectFrom('files')
        .select(['id', 'attachable_type', 'attachable_id', 'collection', 'folder', 'name', 'uploaded_by', 'path'])
        .where('attachable_type', '=', kindOf(table))
        .where('attachable_id', '=', oneOf(some))
        .orderBy('id')
        .execute()
    }
  }
}
