import type { FastifyInstance } from 'fastify'
import { attemptFilter, type ResponsePart, responseParts, type StatisticsSet, statisticsSets } from '../../../shared/quizzes.ts'
import { found, missing } from '../../core/errors.ts'
import { sendFile } from '../../core/files.ts'
import { askedFor, asPerson, numberIn } from '../../core/http.ts'
import { allow, quizAttempt } from '../../rights/index.ts'
import * as reports from './reports.ts'
import { staff } from './router.ts'
import { findAttempt } from './rows.ts'
import * as statistics from './statistics.ts'

export function http(app: FastifyInstance): void {
  /** A file that a student added to an essay. */
  app.get(
    '/quiz-files/:id',
    asPerson(async (ctx, request, reply) => {
      const file = found(
        await ctx.db
          .selectFrom('files')
          .select(['path', 'name', 'mime', 'attachable_id'])
          .where('id', '=', numberIn(request))
          .where('attachable_type', '=', 'quiz_attempt')
          .executeTakeFirst(),
      )
      allow(await quizAttempt.view(ctx, await findAttempt(ctx, file.attachable_id)))
      return sendFile(reply, file)
    }),
  )

  /** report: grades, responses or statistics. The filter is the one of the page, in the same words. */
  app.get(
    '/activities/:id/reports/download',
    asPerson(async (ctx, request, reply) => {
      const activity = await staff(ctx, numberIn(request))
      const format = askedFor(request, 'format') ?? ''
      const group = askedFor(request, 'group')
      const report = askedFor(request, 'report')

      if (report === 'statistics') {
        const from = askedFor(request, 'from') ?? 'highest'
        if (!Object.hasOwn(statisticsSets, from)) missing()
        return statistics.download(ctx, reply, activity, format, group === null ? null : Number(group), from as StatisticsSet)
      }
      if (report !== 'grades' && report !== 'responses') missing()
      const words = Object.fromEntries(
        ['who', 'state', 'first', 'last', 'sort', 'dir'].flatMap((name) => (askedFor(request, name) === null ? [] : [[name, askedFor(request, name)]])),
      )
      const filter = attemptFilter.safeParse({ ...words, counted: askedFor(request, 'counted') === '1', group: group === null ? null : Number(group) })
      if (!filter.success) missing()
      const wanted = (askedFor(request, 'parts') ?? '').split(',')
      const parts = report === 'grades' ? null : (Object.keys(responseParts) as ResponsePart[]).filter((part) => wanted.includes(part))
      return reports.download(ctx, reply, activity, format, filter.data, parts)
    }),
  )
}
