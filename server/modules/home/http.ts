import { TRPCError } from '@trpc/server'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { exportForm } from '../../../shared/home.ts'
import { exportCalendar, feedOwner } from '../../core/calendar.ts'
import type { Context } from '../../core/context.ts'
import { limitDownloads, sendZip } from '../../core/download.ts'
import { found, missing } from '../../core/errors.ts'
import { disposition } from '../../core/files.ts'
import { asAnyone, asPerson } from '../../core/http.ts'
import { limit } from '../../core/limits.ts'
import { privateFilesByPath } from './private-files.ts'

/** Options that make no sense are a plain 400: nobody sits in front of a calendar program to read a form. */
async function sendCalendar(ctx: Context, reply: FastifyReply, query: unknown) {
  const options = exportForm.safeParse(query)
  if (!options.success) throw new TRPCError({ code: 'BAD_REQUEST', cause: options.error })
  const text = await exportCalendar(ctx, options.data)
  return reply.type('text/calendar; charset=utf-8').header('Cache-Control', 'private, no-store').send(text)
}

export function http(app: FastifyInstance): void {
  /** Calendar programs cannot log in: the secret in the address is the key. */
  app.get(
    '/calendar/feed/:file',
    asAnyone(async (ctx, request, reply) => {
      limit(`calendar-feed|${ctx.ip}`, 30, 60)
      const [, token] = /^([A-Za-z0-9]{40})\.ics$/.exec((request.params as { file: string }).file) ?? missing()
      return sendCalendar(found(await feedOwner(ctx, token ?? '')), reply, request.query)
    }),
  )

  app.get(
    '/calendar/export/download',
    asPerson(async (ctx, request, reply) => {
      limitDownloads(ctx)
      reply.header('Content-Disposition', disposition('calendar.ics'))
      return sendCalendar(ctx, reply, request.query)
    }),
  )

  app.get(
    '/user/files/download',
    asPerson(async (ctx, _, reply) => {
      limitDownloads(ctx)
      return sendZip(reply, 'private-files', await privateFilesByPath(ctx, ctx.user.id))
    }),
  )
}
