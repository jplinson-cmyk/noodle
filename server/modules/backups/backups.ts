import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { sql } from 'kysely'
import { z } from 'zod'
import { type BackupOptions, type BackupStatus, contentsLabel, isUnfinished } from '../../../shared/backups.ts'
import { sizeLabel } from '../../../shared/files.ts'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { afterCommit, type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, refuse } from '../../core/errors.ts'
import { onDisk } from '../../core/files.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { settings } from '../../core/settings.ts'
import { contains } from '../../core/text.ts'
import { isYes, managesSite, course as rights } from '../../rights/index.ts'
import { writeCourse } from './write-course.ts'

/** The only writer of the table of backups. Callers ask for the right first. */

export const folder = 'backups'
export const perPage = 30
const hour = 3600 * 1000
const day = 24 * hour

/** Backups from before a choice existed have everything. */
export function optionsOf(backup: { options: unknown }): BackupOptions {
  const { people = false, files = true, grades = true } = (backup.options ?? {}) as Partial<BackupOptions>
  return { people, files, grades: people && grades }
}

export const findBackup = async (ctx: Context, id: number) => found(await ctx.db.selectFrom('backups').selectAll().where('id', '=', id).executeTakeFirst())

// ---- Lists

const rows = (ctx: Context) =>
  ctx.db
    .selectFrom('backups')
    .innerJoin('courses', 'courses.id', 'backups.course_id')
    .leftJoin('users', 'users.id', 'backups.created_by')
    .select(['backups.id', 'backups.status', 'backups.size', 'backups.error', 'backups.options', 'backups.created_at', 'backups.created_by', 'users.name as by'])
    .select(['courses.title', 'courses.deleted_at'])
    .orderBy('backups.id', 'desc')

type Row = Awaited<ReturnType<ReturnType<typeof rows>['execute']>>[number]
const view = ({ id, title, deleted_at, status, size, error, created_at, created_by, by, ...row }: Row) => ({
  id,
  title,
  isDeleted: deleted_at !== null,
  status: status as BackupStatus,
  size: size === null ? '' : sizeLabel(size),
  error,
  created_at,
  by: created_by === null ? 'Automatic' : (by ?? ''),
  contents: contentsLabel(optionsOf(row)),
  // One that hangs would stay for ever.
  canDelete: isIdle({ status, created_at }),
})
export type BackupView = ReturnType<typeof view>

const isIdle = ({ status, created_at }: { status: string; created_at: Date | null }) => !isUnfinished(status as BackupStatus) || (created_at?.getTime() ?? 0) < Date.now() - hour

export async function listAll(ctx: PersonContext, { search, page }: { search: string; page: number }) {
  const text = search.trim()
  let query = rows(ctx)
  let count = ctx.db.selectFrom('backups').innerJoin('courses', 'courses.id', 'backups.course_id')
  if (text !== '') {
    query = query.where((e) =>
      e.or([contains<'courses' | 'backups' | 'users'>('courses.title', text)(e as never), contains<'courses' | 'backups' | 'users'>('courses.code', text)(e as never)]),
    )
    count = count.where((e) => e.or([contains<'courses' | 'backups'>('courses.title', text)(e), contains<'courses' | 'backups'>('courses.code', text)(e)]))
  }
  const [list, { total }, canRestore] = await Promise.all([
    query
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
    count.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    rights.create(ctx),
  ])
  return { backups: list.map(view), total, perPage, canRestore: isYes(canRestore) }
}

/** The newest ones that this person may see: teachers get those without people. */
export async function listOfCourse(ctx: PersonContext, course: Pick<Course, 'id' | 'code'>) {
  const all = managesSite(ctx.user)
  let query = rows(ctx).where('course_id', '=', course.id).limit(50)
  if (!all) query = query.where(sql<boolean>`coalesce((backups.options->>'people')::boolean, false) = false`)
  const [list, canRestore] = await Promise.all([query.execute(), rights.create(ctx)])
  return { code: course.code, canTakePeople: all, canRestore: isYes(canRestore), backups: list.map(view) }
}

/** For "Restore a course": the newest whole ones, for who runs the site. */
export const listReady = async (ctx: PersonContext) => (await rows(ctx).where('status', '=', 'done').limit(20).execute()).map(view)

// ---- Making and deleting

const add = (ctx: Context, courseId: number, options: BackupOptions) =>
  inTransaction(ctx, async (ctx) => {
    const { id } = await ctx.db
      .insertInto('backups')
      .values({ course_id: courseId, created_by: ctx.user?.id ?? null, options: JSON.stringify(options), status: 'queued', created_at: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow()
    await audit(ctx, 'backup.created', { subject: ['course', courseId], courseId, data: options })
    await enqueue(ctx, 'backups.course', { backupId: id })
  })

/** The worker makes the file. */
export async function startBackup(ctx: PersonContext, course: Pick<Course, 'id'>, { people, files, grades }: BackupOptions): Promise<void> {
  if (people && !managesSite(ctx.user)) refuse()
  await inTransaction(ctx, async (ctx) => {
    // Two presses at the same moment make one backup.
    await ctx.db.selectFrom('courses').select('id').where('id', '=', course.id).forUpdate().execute()
    const busy = await ctx.db
      .selectFrom('backups')
      .select('id')
      .where('course_id', '=', course.id)
      .where('status', 'in', ['queued', 'running'])
      .where('created_at', '>', new Date(Date.now() - hour))
      .executeTakeFirst()
    if (busy) fieldErrors({ start: 'A backup of this course is already being made. Wait for it to finish.' })
    await add(ctx, course.id, { people, files, grades: people && grades })
  })
}

type Known = { id: number; course_id: number; path: string | null; created_at: Date | null }

export async function removeBackup(ctx: Context, backup: Known & { status: string }): Promise<void> {
  if (!isIdle(backup)) conflict('This backup is still being made. Wait for it to finish.')
  await drop(ctx, backup)
}

const drop = (ctx: Context, { id, course_id, path, created_at }: Known) =>
  inTransaction(ctx, async (ctx) => {
    await ctx.db.deleteFrom('backups').where('id', '=', id).execute()
    await audit(ctx, 'backup.deleted', { subject: ['course', course_id], courseId: course_id, data: { made: created_at } })
    await afterCommit(ctx, () => path && rm(onDisk(path), { force: true }))
  })

// ---- The worker

const change = (ctx: Context, id: number, values: { status: BackupStatus; path?: string; size?: number; error?: string; finished_at?: Date }) =>
  ctx.db.updateTable('backups').set(values).where('id', '=', id).executeTakeFirst()

const failed = { status: 'failed', error: 'The backup could not be made. The server log has the reason.' } as const

export const createJob = defineJob({
  name: 'backups.course',
  data: z.object({ backupId: z.number() }),
  tries: 1,
  minutes: 30,
  async run(ctx, { backupId }) {
    const backup = await ctx.db.selectFrom('backups').selectAll().where('id', '=', backupId).executeTakeFirst()
    // Deleted while it waited.
    if (!backup) return
    await change(ctx, backupId, { status: 'running' })
    await mkdir(onDisk(folder), { recursive: true })
    const path = `${folder}/${randomBytes(20).toString('hex')}.zip`
    await writeCourse(ctx, backup.course_id, onDisk(path), optionsOf(backup))
    const { size } = await stat(onDisk(path))
    const { numUpdatedRows } = await change(ctx, backupId, { status: 'done', path, size, finished_at: new Date() })
    if (numUpdatedRows === 0n) await rm(onDisk(path), { force: true })
    else if (backup.created_by === null) await dropOld(ctx, backup.course_id)
  },
  failed: (ctx, { backupId }) => change(ctx, backupId, { ...failed, finished_at: new Date() }),
})

/** Only after a new one is whole, so that a row of failures never takes the last good one. What failed before a good one says nothing any more. */
async function dropOld(ctx: Context, courseId: number): Promise<void> {
  const keep = Math.max(1, await settings.get(ctx, 'backup_keep'))
  const made = await ctx.db.selectFrom('backups').selectAll().where('course_id', '=', courseId).where('created_by', 'is', null).orderBy('id', 'desc').execute()
  let good = 0
  for (const backup of made) {
    if (backup.status === 'done') good++
    if (backup.status === 'done' ? good > keep : backup.status === 'failed' && good > 0) await drop(ctx, backup)
  }
}

/** Every change to a course is in the log. Looking at it or saving a copy is no change, and neither is a backup. */
const noChange = ['activity.viewed', 'course.viewed', 'backup.created', 'backup.deleted', 'questions.exported']

export const nightlyJob = defineJob({
  name: 'course-backups',
  every: '0 2 * * *',
  async run(ctx) {
    await tidy(ctx)
    if (!(await settings.get(ctx, 'backup_auto'))) return
    const { rows } = await sql<{ id: number }>`
      with last as (select course_id, max(created_at) as at from backups where created_by is null and status = 'done' group by course_id)
      select c.id from courses c left join last on last.course_id = c.id
      where c.deleted_at is null
        and not exists (select from backups b where b.course_id = c.id and b.status in ('queued', 'running'))
        and (last.at is null or exists (select from audit_events e
          where e.course_id = c.id and e.created_at >= last.at and e.name <> all(${noChange}) and e.name not like '%.downloaded'))
      order by c.id`.execute(ctx.db)
    for (const { id } of rows) await add(ctx, id, { people: true, files: true, grades: true })
  },
})

/** What a worker that was cut off left behind. */
async function tidy(ctx: Context): Promise<void> {
  const before = new Date(Date.now() - day)
  await ctx.db
    .updateTable('backups')
    .set({ ...failed, finished_at: new Date() })
    .where('status', 'in', ['queued', 'running'])
    .where('created_at', '<', before)
    .execute()
  // Noodle 1 kept the uploaded ones in a folder of their own.
  for (const place of [folder, `${folder}/uploads`]) {
    const files = (await readdir(onDisk(place), { withFileTypes: true }).catch(() => [])).filter((file) => file.isFile()).map((file) => `${place}/${file.name}`)
    if (files.length === 0) continue
    const known = await ctx.db.selectFrom('backups').select('path').where('path', 'in', files).execute()
    for (const path of files) {
      if (!known.some((row) => row.path === path) && (await stat(onDisk(path))).mtime < before) await rm(onDisk(path), { force: true })
    }
  }
}
