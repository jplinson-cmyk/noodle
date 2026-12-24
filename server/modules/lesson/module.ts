import { askedFor, asPerson, numberIn } from '../../core/http.ts'
import { defineJob } from '../../core/jobs.ts'
import { defineModule } from '../../core/module.ts'
import { finishAbandoned } from './attempts.ts'
import { ownData } from './own-data.ts'
import { download } from './reports.ts'
import { lessonRouter, staff } from './router.ts'
import { lessonType } from './type.ts'

export const lesson = defineModule({
  name: 'lesson',
  router: lessonRouter,
  activityTypes: [lessonType],
  http(app) {
    app.get(
      '/activities/:id/lesson/reports/download',
      asPerson(async (ctx, request, reply) => {
        const activity = await staff(ctx, numberIn(request))
        const group = askedFor(request, 'group')
        // A group that is no number is none of theirs, and that is a 404.
        return download(ctx, activity, askedFor(request, 'report'), group === null ? null : Number(group) || 0, reply)
      }),
    )
  },
  jobs: [defineJob({ name: 'lesson-attempts-finish', every: '*/5 * * * *', run: finishAbandoned })],
  contentTables: { lessons: ['activities', 'activity_id'], lesson_pages: ['activities', 'activity_id'] },
  peopleTables: { lesson_attempts: ['activities', 'activity_id'], lesson_answers: ['lesson_attempts', 'lesson_attempt_id'] },
  ownData,
})
