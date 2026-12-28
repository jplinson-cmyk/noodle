import { rm, stat } from 'node:fs/promises'
import { z } from 'zod'
import { type BackupSource, type RestoreState, restoreForm } from '../../../shared/backups.ts'
import { endingOf } from '../../../shared/files.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { onDisk } from '../../core/files.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { preferences } from '../../core/preferences.ts'
import { decrypt } from '../../core/secret.ts'
import { settings } from '../../core/settings.ts'
import { allow, course as courseRights, backup as rights } from '../../rights/index.ts'
import { options } from '../courses/categories.ts'
import { asker } from '../courses/copies.ts'
import { type Archive, BadBackup, openArchive } from './archive.ts'
import { findBackup } from './backups.ts'
import { type AsPerson, restoreCourse } from './restore-course.ts'

/** "Restore a course". Callers ask for the right first: course.create. The worker does the work. */

const hour = 3600 * 1000
const week = 7 * 24 * hour
const cutOff = 'The work was cut off. Nothing was added. Try it again.'

// ---- The last restore of a person

const noted = (ctx: Context, userId: number) => preferences.get<RestoreState | null>(ctx, userId, 'backups.restore', null)
const note = (ctx: Context, userId: number, state: RestoreState) => preferences.set(ctx, userId, 'backups.restore', state)

export async function lastRestore(ctx: PersonContext): Promise<RestoreState | null> {
  const state = await noted(ctx, ctx.user.id)
  const age = Date.now() - Date.parse(state?.at ?? '')
  if (!state || !(age < week)) return null
  return state.status === 'queued' && age > hour ? { status: 'failed', title: state.title, at: state.at, error: cutOff } : state
}

// ---- Which backup

type Found = { path: string; categoryId: number | null; isUpload: boolean }

async function locate(ctx: PersonContext, source: BackupSource): Promise<Found> {
  if ('upload' in source) return { path: await uploaded(ctx, source.upload), categoryId: null, isUpload: true }
  const backup = await findBackup(ctx, source.backupId)
  allow(await rights.view(ctx, backup))
  if (backup.status !== 'done' || !backup.path) missing()
  const course = await ctx.db.selectFrom('courses').select('category_id').where('id', '=', backup.course_id).executeTakeFirst()
  return { path: backup.path, categoryId: course?.category_id ?? null, isUpload: false }
}

/** What core/files.ts does in opened(), but that holds everybody to the limit for ordinary files, and a backup may be as large as the server takes. */
async function uploaded(ctx: PersonContext, upload: string): Promise<string> {
  const gone = () => fieldErrors({ file: 'The file is no longer here. Choose it again.' })
  let file: { path: string; name: string; size: number; userId: number; until: number }
  try {
    file = JSON.parse(decrypt(upload))
  } catch {
    return gone()
  }
  const there = await stat(onDisk(file.path)).catch(() => null)
  if (file.userId !== ctx.user.id || file.until < Date.now() || there?.size !== file.size) return gone()
  if (endingOf(file.name) !== 'zip') fieldErrors({ file: 'This is not a zip file. Choose a backup made by Noodle.' })
  return file.path
}

export async function forgetUpload(ctx: PersonContext, upload: string): Promise<void> {
  await rm(onDisk(await uploaded(ctx, upload)), { force: true })
}

/** What is in it, and how the form starts. */
export async function readBackup(ctx: PersonContext, source: BackupSource) {
  const { path, categoryId, isUpload } = await locate(ctx, source)
  let archive: Archive
  try {
    archive = await openArchive(onDisk(path))
  } catch (error) {
    if (!(error instanceof BadBackup)) throw error
    // It may hold names and marks of another program.
    if (isUpload) await rm(onDisk(path), { force: true })
    return fieldErrors({ file: error.message })
  }
  await archive.close()
  const { format: _, version: __, ...holds } = archive.manifest
  const categories = await options(ctx)
  const start = [categoryId, await settings.get(ctx, 'course_default_category')].find((id) => categories.some((one) => one.value === id)) ?? null
  const values = { title: `${holds.title.slice(0, 185)} (restored)`, code: await freeCodeLike(ctx, holds.code), category_id: start, people: false }
  return { holds: { ...holds, grades: holds.people && holds.grades !== false }, categories, values }
}

/** The code itself, or code-2, code-3. Deleted courses keep theirs. */
async function freeCodeLike(ctx: Context, code: string): Promise<string> {
  const base = code.slice(0, 45)
  const { rows } = {
    rows: await ctx.db
      .selectFrom('courses')
      .select('code')
      .where('code', 'like', `${base.replace(/[\\%_]/g, '\\$&')}%`)
      .execute(),
  }
  const taken = new Set(rows.map((row) => row.code))
  if (!taken.has(code)) return code
  for (let number = 2; ; number++) if (!taken.has(`${base}-${number}`)) return `${base}-${number}`
}

// ---- The restore

export async function startRestore(ctx: PersonContext, source: BackupSource, form: z.output<typeof restoreForm>): Promise<void> {
  const { path, isUpload } = await locate(ctx, source)
  const [category, taken] = await Promise.all([
    ctx.db
      .selectFrom('categories')
      .select('id')
      .where('id', '=', form.category_id ?? 0)
      .executeTakeFirst(),
    ctx.db.selectFrom('courses').select('id').where('code', '=', form.code).executeTakeFirst(),
  ])
  if (!category) fieldErrors({ category_id: 'Choose a category.' })
  if (taken) fieldErrors({ code: 'Another course uses this short name. Deleted courses keep theirs.' })

  await inTransaction(ctx, async (ctx) => {
    // Two presses at the same moment make one course.
    await ctx.db.selectFrom('users').select('id').where('id', '=', ctx.user.id).forUpdate().execute()
    ctx.memo.clear()
    if ((await lastRestore(ctx))?.status === 'queued') fieldErrors({ title: 'Another course is still being restored. Wait for it to finish.' })
    const at = new Date().toISOString()
    await note(ctx, ctx.user.id, { status: 'queued', title: form.title, at })
    await enqueue(ctx, 'backups.restore', { userId: ctx.user.id, path, isUpload, form, at })
  })
}

export const restoreJob = defineJob({
  name: 'backups.restore',
  data: z.object({ userId: z.number(), path: z.string(), isUpload: z.boolean(), form: restoreForm, at: z.string() }),
  tries: 1,
  minutes: 30,
  async run(system, { userId, path, isUpload, form: { people, ...as }, at }) {
    try {
      const ctx = (await asker(system, userId)) as AsPerson
      // They may have lost the right while this waited.
      allow(await courseRights.create(ctx))
      const archive = await openArchive(onDisk(path))
      try {
        await inTransaction(ctx, async (ctx) => {
          const { course, notes } = await restoreCourse(ctx, archive, { ...as, category_id: found(as.category_id) }, people)
          await audit(ctx, 'course.restored', { subject: ['course', course.id], courseId: course.id, data: { title: course.title, from: 'backup', people } })
          await note(ctx, userId, { status: 'done', title: course.title, at, course_id: course.id, notes })
        })
      } finally {
        await archive.close()
      }
    } catch (error) {
      if (!(error instanceof BadBackup)) throw error
      await note(system, userId, { status: 'failed', title: as.title, at, error: error.message })
    }
    if (isUpload) await rm(onDisk(path), { force: true })
  },
  async failed(ctx, { userId, path, isUpload, form, at }) {
    if (isUpload) await rm(onDisk(path), { force: true })
    await note(ctx, userId, { status: 'failed', title: form.title, at, error: 'The course could not be restored. Nothing was added. The server log has the reason.' })
  },
})
