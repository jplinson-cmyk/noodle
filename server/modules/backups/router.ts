import { z } from 'zod'
import { backupForm, backupSource, fileForm, restoreForm } from '../../../shared/backups.ts'
import { config } from '../../config.ts'
import type { PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, course as courseRights, backup as rights } from '../../rights/index.ts'
import { findBackup, listAll, listOfCourse, listReady, removeBackup, startBackup } from './backups.ts'
import { forgetUpload, lastRestore, readBackup, startRestore } from './restores.ts'

const id = z.number().int().positive()
const ofCourse = z.object({ courseId: id })

/** The course, when this person may change it. */
async function courseFor(ctx: PersonContext, courseId: number) {
  const course = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).executeTakeFirst())
  allow(await courseRights.update(ctx, course))
  return course
}

/** For who may make courses: a restore is a new course. */
const restorer = person.use(async ({ ctx, next }) => {
  allow(await courseRights.create(ctx))
  return next()
})

export const backupsRouter = router({
  list: person.input(z.object({ search: z.string().max(200), page: z.number().int().min(1).max(100_000) })).query(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    return listAll(ctx, input)
  }),
  ofCourse: person.input(ofCourse).query(async ({ ctx, input }) => listOfCourse(ctx, await courseFor(ctx, input.courseId))),
  start: person.input(backupForm.and(ofCourse)).mutation(async ({ ctx, input: { courseId, ...form } }) => startBackup(ctx, await courseFor(ctx, courseId), form)),
  delete: person.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const backup = await findBackup(ctx, input.id)
    allow(await rights.delete(ctx, backup))
    await removeBackup(ctx, backup)
  }),

  // ---- Restore a course

  restoring: restorer.query(async ({ ctx }) => ({ last: await lastRestore(ctx), maxMb: config.maxUploadMb, backups: await listReady(ctx) })),
  readFile: restorer.input(fileForm).mutation(({ ctx, input }) => readBackup(ctx, { upload: input.file ?? '' })),
  read: restorer.input(z.object({ backupId: id })).query(({ ctx, input }) => readBackup(ctx, input)),
  forgetFile: restorer.input(z.object({ upload: z.string().max(4000) })).mutation(({ ctx, input }) => forgetUpload(ctx, input.upload)),
  restore: restorer.input(restoreForm.and(z.object({ source: backupSource }))).mutation(({ ctx, input: { source, ...form } }) => startRestore(ctx, source, form)),
})
