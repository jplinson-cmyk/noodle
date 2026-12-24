import type { FastifyInstance } from 'fastify'
import { kindOf } from '../../shared/files.ts'
import { config } from '../config.ts'
import { allow } from '../rights/answer.ts'
import * as fileRights from '../rights/file.ts'
import { signIns } from './audit.ts'
import { calendarJobs, forgetGroup } from './calendar.ts'
import type { Context } from './context.ts'
import { fieldErrors, found, missing } from './errors.ts'
import { clearUploads, limitMb, receive, sendFile } from './files.ts'
import { gradeJobs, gradeReleased } from './gradebook.ts'
import { asPerson, contextOf, numberIn } from './http.ts'
import { defineJob } from './jobs.ts'
import { limit } from './limits.ts'
import { defineModule } from './module.ts'
import { courseNote, noticeJobs } from './notify.ts'
import { settings } from './settings.ts'
import { siteImages } from './site-images.ts'
import { coreRouter } from './start.ts'

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 3600 * 1000)

/** Page views and log ins go after a while. Everything else in the log stays. */
export async function pruneAudit(ctx: Context): Promise<void> {
  const days = await settings.get(ctx, 'audit_retention_days')
  if (days === 0) return
  await ctx.db
    .deleteFrom('audit_events')
    .where('name', 'in', ['activity.viewed', 'course.viewed', ...signIns])
    .where('created_at', '<', daysAgo(days))
    .execute()
}

const pruneRuns = (ctx: Context) => ctx.db.deleteFrom('scheduled_runs').where('started_at', '<', daysAgo(7)).execute()

function http(app: FastifyInstance): void {
  /** A browser shows only these itself. Everything else is saved, SVG and HTML included. */
  const shown = ['image', 'pdf']

  const readable = (how: (kind: string) => { inline: boolean }) =>
    asPerson(async (ctx, request, reply) => {
      const file = found(await ctx.db.selectFrom('files').selectAll().where('id', '=', numberIn(request)).executeTakeFirst())
      allow(await fileRights.view(ctx, file))
      return sendFile(reply, file, how(kindOf(file.mime)))
    })

  app.get(
    '/files/:id',
    readable((kind) => ({ inline: shown.includes(kind) })),
  )
  app.get(
    '/files/:id/download',
    readable(() => ({ inline: false })),
  )
  /** For the players of the browser. They skip ahead by asking for a part. */
  app.get(
    '/files/:id/play',
    readable((kind) => (kind === 'audio' || kind === 'video' ? { inline: true } : missing())),
  )

  // Open during maintenance and for visitors: the page for logging in shows them.
  app.get('/site-images/:key', async (request, reply) => siteImages.send(await contextOf(request, reply), (request.params as { key: string }).key, reply))

  app.post(
    '/api/upload',
    asPerson(async (ctx, request) => {
      limit(`upload|${ctx.user.id}`, 120, 60)
      // Whoever runs the site also uploads backups and plugins. The form that takes the file asks for its own limit again.
      const megabytes = ctx.user.site_role === 'member' ? await limitMb(ctx) : config.maxUploadMb
      const part = await request.file({ limits: { files: 1, fields: 0, fileSize: megabytes * 1024 ** 2 }, throwFileSizeLimit: false })
      if (!part) return fieldErrors({ file: 'Choose a file.' })
      return receive(ctx, part.filename, part.file)
    }),
  )
}

/** What the core itself brings: the frame of every page, files, notices, imported calendars, releasing marks and its planned work. */
export const core = defineModule({
  name: 'core',
  router: coreRouter,
  http,
  jobs: [
    ...noticeJobs,
    ...calendarJobs,
    ...gradeJobs,
    defineJob({ name: 'old-page-views', every: '10 0 * * *', run: pruneAudit }),
    defineJob({ name: 'old-task-runs', every: '20 0 * * *', run: pruneRuns }),
    defineJob({ name: 'old-uploads', every: '30 0 * * *', run: clearUploads }),
  ],
  notices: [gradeReleased, courseNote],
  on: { 'group.deleting': forgetGroup },
})
