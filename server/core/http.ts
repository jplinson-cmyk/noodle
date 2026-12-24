import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Db } from '../db/client.ts'
import type { Context, PersonContext } from './context.ts'
import { missing } from './errors.ts'
import { identify } from './session.ts'
import { demandOpenSite, demandPerson, demandReady } from './visit.ts'

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
  }
  interface FastifyContextConfig {
    /** Other programs send something here, such as an LTI tool. It must prove itself, and the cookie of a person must count for nothing. */
    fromOutside?: boolean
  }
}

export const contextOf = (request: FastifyRequest, reply: FastifyReply): Promise<Context> =>
  identify({ db: request.server.db, user: null, session: null, ip: request.ip, memo: new Map(), web: { request, reply } })

type Work<Ctx> = (ctx: Ctx, request: FastifyRequest, reply: FastifyReply) => unknown

/** An address outside the API that only people who are logged in may ask: app.get('/files/:id', asPerson(async (ctx, request, reply) => ...)). It asks for the right itself. */
export const asPerson = (work: Work<PersonContext>) => async (request: FastifyRequest, reply: FastifyReply) => {
  const ctx = await contextOf(request, reply)
  await demandOpenSite(ctx)
  demandPerson(ctx)
  await demandReady(ctx)
  return work(ctx, request, reply)
}

/** An address for everybody, such as a calendar feed with a key in it. */
export const asAnyone = (work: Work<Context>) => async (request: FastifyRequest, reply: FastifyReply) => {
  const ctx = await contextOf(request, reply)
  await demandOpenSite(ctx)
  return work(ctx, request, reply)
}

/** The number in '/files/:id'. Anything else is a page that does not exist. */
export function numberIn(request: FastifyRequest, name = 'id'): number {
  const text = String((request.params as Record<string, unknown>)[name] ?? '')
  return /^\d{1,15}$/.test(text) ? Number(text) : missing()
}

/** One value behind the question mark, or null. */
export function askedFor(request: FastifyRequest, name: string): string | null {
  const value = (request.query as Record<string, unknown>)[name]
  return typeof value === 'string' && value !== '' ? value : null
}
