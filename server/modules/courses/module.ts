import type { FastifyInstance } from 'fastify'
import { asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { allow, course as rights } from '../../rights/index.ts'
import { sendReport } from './completion.ts'
import { copiedNotice, copyJob, openCourse } from './copies.ts'
import { importJob } from './imports.ts'
import { coursesRouter } from './router.ts'

export const courses = defineModule({
  name: 'courses',
  router: coursesRouter,
  http: (app: FastifyInstance): void =>
    void app.get(
      '/courses/:course/reports/completion/export',
      asPerson(async (ctx, request, reply) => {
        const course = await openCourse(ctx, numberIn(request, 'course'))
        allow(await rights.viewReports(ctx, course))
        return sendReport(ctx, course, reply)
      }),
    ),
  jobs: [copyJob, importJob],
  notices: [copiedNotice],
  menus: {
    course: [
      { label: 'Settings', url: '/courses/:course/settings', order: 20, can: rights.update },
      { label: 'Course completion', url: '/courses/:course/completion/mine', order: 35, can: rights.viewOwnCompletion },
      { label: 'Course completion', url: '/courses/:course/completion', order: 100, more: true, can: rights.update },
      { label: 'Import', url: '/courses/:course/import', order: 110, more: true, can: rights.update },
      { label: 'Copy course', url: '/courses/:course/copy', order: 120, more: true, can: rights.copy },
      { label: 'Reset course', url: '/courses/:course/reset', order: 130, more: true, can: rights.update },
    ],
    courseReports: [{ label: 'Course completion', url: '/courses/:course/reports/completion', order: 40, can: rights.viewReports }],
  },
  contentTables: {
    courses: null,
    groupings: ['courses', 'course_id'],
    groups: ['courses', 'course_id'],
    grouping_groups: ['groupings', 'grouping_id'],
  },
  peopleTables: { enrolments: ['courses', 'course_id'], group_members: ['groups', 'group_id'] },
})
