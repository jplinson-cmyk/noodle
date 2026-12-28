import { existsSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { startDownload } from '../../core/download.ts'
import { missing } from '../../core/errors.ts'
import { onDisk, sendFile } from '../../core/files.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { slug } from '../../core/text.ts'
import { allow, course as courseRights, backup as rights } from '../../rights/index.ts'
import { createJob, findBackup, nightlyJob, optionsOf } from './backups.ts'
import { restoreJob } from './restores.ts'
import { backupsRouter } from './router.ts'
import { siteBackupJob } from './site-backup.ts'

export const backups = defineModule({
  name: 'backups',
  router: backupsRouter,
  http: (app: FastifyInstance): void =>
    void app.get(
      '/backups/:id/download',
      asPerson(async (ctx, request, reply) => {
        const backup = await findBackup(ctx, numberIn(request))
        allow(await rights.view(ctx, backup))
        const { path, status, course_id: courseId, created_at } = backup
        if (status !== 'done' || !path || !existsSync(onDisk(path))) return missing()
        const course = await ctx.db.selectFrom('courses').select('code').where('id', '=', courseId).executeTakeFirst()
        await startDownload(ctx, 'backup.downloaded', { subject: ['course', courseId], courseId, data: { people: optionsOf(backup).people } })
        // bio-101-2026-12-23-1405.zip
        const at = created_at?.toISOString().slice(0, 16).replace('T', '-').replace(':', '') ?? ''
        return sendFile(reply, { path, name: `${slug(course?.code ?? '') || `course-${courseId}`}-${at}.zip`, mime: 'application/zip' })
      }),
    ),
  jobs: [createJob, restoreJob, nightlyJob, siteBackupJob],
  menus: {
    course: [{ label: 'Backup', url: '/courses/:course/backups', order: 95, more: true, can: courseRights.update }],
    admin: [
      { tab: 'Courses', group: 'Backup', label: 'Backups', url: '/admin/backups', order: 40, can: rights.viewAny },
      { tab: 'Courses', group: 'Backup', label: 'Restore a course', url: '/admin/restore', order: 50, can: courseRights.create },
    ],
  },
})
