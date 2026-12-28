import type { FastifyInstance, FastifyRequest } from 'fastify'
import { completionFilters, logFilters } from '../../../shared/reports.ts'
import type { Context } from '../../core/context.ts'
import { sendTable, startDownload } from '../../core/download.ts'
import { missing } from '../../core/errors.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { badge, course as rights } from '../../rights/index.ts'
import { openCourse } from '../people/course.ts'
import { completionTable } from './activities.ts'
import { logHead, logTable } from './log.ts'
import { reportsRouter } from './router.ts'

/** The format in the address, when it is one of these. */
const formatIn = (request: FastifyRequest, ...known: string[]): string => {
  const { format = '' } = request.params as { format?: string }
  return known.includes(format) ? format : missing()
}

/** The filters of the page stand behind the question mark. */
function http(app: FastifyInstance): void {
  app.get(
    '/api/courses/:course/reports/logs/:format',
    asPerson(async (ctx, request, reply) => {
      const course = await openCourse(ctx, numberIn(request, 'course'), rights.viewLogs)
      const format = formatIn(request, 'csv', 'xlsx', 'html', 'json')
      const filters = logFilters.parse(request.query)
      await startDownload(ctx, 'logs.downloaded', { subject: ['course', course.id], courseId: course.id })
      return sendTable(reply, format, `${course.code} logs`, logHead, await logTable(ctx, course, filters))
    }),
  )
  app.get(
    '/api/courses/:course/reports/activity-completion/:format',
    asPerson(async (ctx, request, reply) => {
      const course = await openCourse(ctx, numberIn(request, 'course'), rights.viewReports)
      const format = formatIn(request, 'csv', 'xlsx')
      const { head, rows } = await completionTable(ctx, course, completionFilters.parse(request.query))
      await startDownload(ctx, 'activity_completion.downloaded', { subject: ['course', course.id], courseId: course.id })
      return sendTable(reply, format, `${course.code} activity completion`, head, rows)
    }),
  )
}

const ownData = async (ctx: Context, userId: number) => ({
  badges: await ctx.db
    .selectFrom('badge_awards')
    .innerJoin('badges', 'badges.id', 'badge_awards.badge_id')
    .select(['badges.name as badge', 'badge_awards.awarded_at', 'badge_awards.is_public'])
    .where('badge_awards.user_id', '=', userId)
    .orderBy('badge_awards.id')
    .execute(),
})

const reportsOf = '/courses/:course/reports'

// The notice about a new badge and the hourly job that gives them are in core/course-rules.ts. Backups and copies of a
// course leave badges out, as in Noodle 1, and a badge somebody earned stays when their account is erased, without the name.
export const reports = defineModule({
  name: 'reports',
  router: reportsRouter,
  http,
  menus: {
    course: [
      { label: 'Reports', url: reportsOf, order: 50, can: rights.viewReports },
      { label: 'Badges', url: '/courses/:course/badges', order: 90, more: true, also: ['/badges'], can: rights.view },
    ],
    courseReports: [
      { label: 'Logs', url: `${reportsOf}/logs`, order: 10, can: rights.viewLogs },
      { label: 'Live logs', url: `${reportsOf}/live-logs`, order: 15, can: rights.viewLogs },
      { label: 'Activity report', url: `${reportsOf}/activity`, order: 20, can: rights.viewReports },
      { label: 'Course participation', url: `${reportsOf}/participation`, order: 25, can: rights.viewReports },
      { label: 'Activity completion', url: `${reportsOf}/activity-completion`, order: 35, can: rights.viewReports },
    ],
    admin: [{ tab: 'General', group: 'Badges', label: 'Site badges', url: '/admin/badges', order: 60, can: (ctx) => badge.create(ctx) }],
  },
  ownData,
})
