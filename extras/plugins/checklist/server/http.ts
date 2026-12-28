import type { FastifyInstance } from 'fastify'
import { sendTable, startDownload } from '../../../../server/core/download.ts'
import { missing } from '../../../../server/core/errors.ts'
import { askedFor, asPerson, numberIn } from '../../../../server/core/http.ts'
import { time } from '../../../../server/core/time.ts'
import { overviewTable } from './lists.ts'
import { reportable } from './router.ts'

/** Noodle puts /addons/checklist in front of every address here. */
export function http(app: FastifyInstance): void {
  app.get(
    '/activities/:id/overview/download',
    asPerson(async (ctx, request, reply) => {
      const activity = await reportable(ctx, numberIn(request))
      const [format, group] = [askedFor(request, 'format') ?? '', askedFor(request, 'group')]
      if (!['csv', 'xlsx'].includes(format)) missing()
      // A group that is no number is none of theirs, and that is a 404.
      const { head, rows } = await overviewTable(ctx, activity, group === null ? null : Number(group) || 0, (moment) => time.show(ctx, moment))
      await startDownload(ctx, 'checklist.students.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })
      return sendTable(reply, format, `${activity.title} checklist`, head, rows)
    }),
  )
}
