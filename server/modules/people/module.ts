import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Context } from '../../core/context.ts'
import { formats, sendTable, startDownload } from '../../core/download.ts'
import { missing } from '../../core/errors.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { defineJob } from '../../core/jobs.ts'
import { defineModule } from '../../core/module.ts'
import { course as rights } from '../../rights/index.ts'
import { openCourse } from './course.ts'
import { endingNotice, warnAboutEndings } from './endings.ts'
import { addedNotice } from './enrolments.ts'
import { followCourse, syncCohorts } from './methods.ts'
import { participantTable } from './participants.ts'
import { peopleRouter } from './router.ts'

const ticked = z.object({ ids: z.array(z.number().int().positive()).max(100_000) })

function http(app: FastifyInstance): void {
  /** The ticked people as a file. It is a POST, because an address has no room for a whole course. */
  app.post(
    '/api/courses/:course/participants/:format',
    asPerson(async (ctx, request, reply) => {
      const course = await openCourse(ctx, numberIn(request, 'course'), rights.viewParticipants)
      const { format = '' } = request.params as { format?: string }
      const input = ticked.safeParse(request.body)
      if (!Object.hasOwn(formats, format) || !input.success) return missing()
      const { head, rows } = await participantTable(ctx, course, input.data.ids)
      await startDownload(ctx, 'participants.downloaded', { subject: ['course', course.id], courseId: course.id })
      return sendTable(reply, format, `${course.code} participants`, head, rows)
    }),
  )
}

const ownData = async (ctx: Context, userId: number) => ({
  courses: await ctx.db
    .selectFrom('enrolments')
    .innerJoin('courses', 'courses.id', 'enrolments.course_id')
    .select([
      'courses.title as course',
      'enrolments.role',
      'enrolments.created_at as since',
      'enrolments.last_accessed_at as last_access',
      'enrolments.ended_at',
      'enrolments.completed_at',
    ])
    .where('enrolments.user_id', '=', userId)
    .orderBy('enrolments.id')
    .execute(),
})

export const people = defineModule({
  name: 'people',
  router: peopleRouter,
  http,
  notices: [addedNotice, endingNotice],
  jobs: [
    defineJob({ name: 'cohort-sync', every: '* * * * *', run: (ctx) => syncCohorts(ctx) }),
    defineJob({ name: 'enrolment-endings', every: '0 * * * *', run: warnAboutEndings }),
  ],
  menus: {
    person: [
      { label: 'Profile', url: '/user', order: 20 },
      { label: 'Reports', url: '/user/reports', order: 60 },
    ],
    course: [
      { label: 'Participants', url: '/courses/:course/participants', order: 25, can: rights.seeParticipants },
      { label: 'Enrolment methods', url: '/courses/:course/enrolment-methods', order: 120, more: true, can: rights.update },
      { label: 'Switch role', url: '/courses/:course/switch-role', order: 200, more: true, can: rights.switchRole },
    ],
  },
  on: { 'course.changed': (ctx, { courseId }) => followCourse(ctx, courseId) },
  ownData,
})
