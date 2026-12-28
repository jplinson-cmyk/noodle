import { existsSync } from 'node:fs'
import { join } from 'node:path'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import serveStatic from '@fastify/static'
import { TRPCError } from '@trpc/server'
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify'
import { getHTTPStatusCodeFromError } from '@trpc/server/http'
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { sql } from 'kysely'
import { config, root } from './config.ts'
import { contextOf } from './core/http.ts'
import { limit } from './core/limits.ts'
import { log, safePath } from './core/log.ts'
import { modules } from './core/module.ts'
import { escapeHtml } from './core/text.ts'
import { problem, router } from './core/trpc.ts'
import type { Db } from './db/client.ts'
import './modules/index.ts'

const screens = join(root, 'dist')

/** What a page of this site may never do, so a mistake elsewhere does less harm. Pictures, videos and frames may come from other sites: people put them into courses. */
const policy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "img-src 'self' https: http: blob:",
  "media-src 'self' https: http: blob:",
  "frame-src 'self' https: http:",
  "form-action 'self' https: http:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

const headers = {
  'Content-Security-Policy': policy,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  // Addresses of courses and people do not travel to other sites.
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
}

/** Whose word counts about where a visitor comes from. '*' is whoever connects, as in Noodle 1. What that one says about others in front of it is not believed. */
const trusted = () => (config.proxies.includes('*') ? (_: string, hop: number) => hop === 0 : config.proxies.length > 0 && config.proxies)

/** The program for the web. `db` is kept open: whoever made it closes it. */
export async function buildApp(db: Db): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: trusted(),
    bodyLimit: 4 * 1024 ** 2,
    // A big upload over a slow line takes its time.
    requestTimeout: 60 * 60_000,
    routerOptions: { maxParamLength: 5000 },
    // /courses/ is /courses. The part that sends the built screens would take it for a folder.
    rewriteUrl: ({ url = '/' }) => url.replace(/^([^?]*[^/?])\/+(?=\?|$)/, '$1'),
  })
  app.decorate('db', db)

  app.addHook('onRequest', async (request, reply) => {
    // Every async function that gives back the reply listens for its end. Node warns at eleven, as if one was forgotten.
    reply.raw.setMaxListeners(30)
    reply.headers(headers)
    if (request.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000')
    if (request.url.startsWith('/api')) reply.header('Cache-Control', 'no-store')
    guard(request)
  })
  app.addHook('onResponse', async (request, reply) => {
    log.debug('request', { method: request.method, path: safePath(request.url), status: reply.statusCode, ms: Math.round(reply.elapsedTime) })
  })
  app.setErrorHandler<FastifyError>((error, request, reply) => answer(asKnown(error), error, request, reply))
  app.setNotFoundHandler((request, reply) => screen(request, reply))

  await app.register(cookie)
  await app.register(multipart)
  await app.register(serveStatic, {
    root: screens,
    serve: existsSync(screens),
    index: false,
    // vite.config.ts writes the .gz files.
    preCompressed: true,
    // The names of these files change with what is in them.
    cacheControl: false,
    setHeaders(reply, path) {
      // Files of people come this way, too, and have said it already.
      if (path.startsWith(screens)) reply.header('Cache-Control', path.startsWith(join(screens, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache')
    },
  })

  app.get('/', (request, reply) => screen(request, reply))
  app.get('/up', async () => {
    await sql`select 1`.execute(db)
    return { ok: true }
  })
  await app.register(fastifyTRPCPlugin, {
    prefix: '/api',
    trpcOptions: {
      router: apiRouter(),
      createContext: ({ req, res }: { req: FastifyRequest; res: FastifyReply }) => contextOf(req, res),
      maxBatchSize: 50,
      onError({ error, path }: { error: TRPCError; path?: string }) {
        if (error.code === 'INTERNAL_SERVER_ERROR') log.error('A call failed.', { error: error.cause ?? error, path })
      },
    },
  })
  // Each in a room of its own, so what one of them adds, such as another way to read a body, is not there for the others.
  for (const module of modules()) if (module.http) await app.register(async (own) => module.http?.(own))
  return app
}

/** The whole API, plugins included. */
export const apiRouter = () => router(Object.fromEntries(modules().flatMap((module) => (module.router ? [[module.name, module.router]] : []))))

const ownPc = ['localhost', '127.0.0.1', '[::1]']

/** The browser says which page asks. While somebody works on the program, that page comes from Vite on another port. */
function ownOrigin({ headers: { origin = '' }, protocol, host }: FastifyRequest, local: boolean): boolean {
  if (origin === config.url.origin) return true
  return local && (origin === `${protocol}://${host}` || (!config.production && URL.canParse(origin) && ownPc.includes(new URL(origin).hostname)))
}

/** Runs before everything else: the right name of the site, no changes from other sites, and not too much at once. */
function guard(request: FastifyRequest): void {
  // Another name could make the site write wrong links into emails, or be a page elsewhere that points its name at this server.
  const local = ownPc.includes(request.hostname)
  if (request.host !== config.url.host && !local) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This is not the address of the site.' })

  // shortcut: one number for all behind one address, room for a school where many share it. Count per person when that is too few.
  limit(`requests|${request.ip}`, 6000, 60)

  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method) || request.routeOptions.config.fromOutside) return
  if (!ownOrigin(request, local)) throw new TRPCError({ code: 'FORBIDDEN', message: 'This did not come from a page of this site.' })
  const type = request.headers['content-type'] ?? ''
  const right = request.url.split('?')[0] === '/api/upload' ? 'multipart/form-data' : 'application/json'
  if (request.url.startsWith('/api') && !type.startsWith(right)) throw new TRPCError({ code: 'UNSUPPORTED_MEDIA_TYPE', message: 'This kind of content is not understood here.' })
}

const byStatus: Record<number, [TRPCError['code'], string]> = {
  400: ['BAD_REQUEST', 'This request could not be understood.'],
  404: ['NOT_FOUND', 'This page could not be found.'],
  413: ['PAYLOAD_TOO_LARGE', 'This is too large.'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'This kind of content is not understood here.'],
}

/** What Fastify refuses itself has a status, too. Anything else is a mistake of ours. */
function asKnown(error: FastifyError): TRPCError {
  if (error instanceof TRPCError) return error
  const status = error.statusCode ?? 500
  const [code, message] = byStatus[status] ?? (status < 500 ? (byStatus[400] as [TRPCError['code'], string]) : (['INTERNAL_SERVER_ERROR', ''] as const))
  return new TRPCError({ code, message })
}

/** The same form as the errors of the API: { message, data: { code, httpStatus, fields } }. Somebody who opened an address in the browser gets a page. */
function answer(error: TRPCError, original: Error, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const status = getHTTPStatusCodeFromError(error)
  if (status >= 500 && status !== 503) log.error('A request failed.', { error: original, method: request.method, path: safePath(request.url) })
  const { message, fields, wait } = problem(error)
  reply.code(status).removeHeader('Content-Disposition').header('Cache-Control', 'no-store').header('Content-Security-Policy', policy)
  if (wait) reply.header('Retry-After', wait)
  if (status === 503) reply.header('Retry-After', 600)

  if (!wantsPage(request)) return reply.type('application/json; charset=utf-8').send({ message, data: { code: error.code, httpStatus: status, fields, wait } })
  if (status === 401) return reply.redirect(`/login?${new URLSearchParams({ next: request.url })}`)
  const text = escapeHtml(message)
  return reply
    .type('text/html; charset=utf-8')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${text}</title></head><body><h1>${text}</h1><p><a href="/">Go to the home page</a></p></body></html>`,
    )
}

/** Another site can send the browser of a person here with a form, too. */
const wantsPage = (request: FastifyRequest) =>
  (request.method === 'GET' || request.routeOptions.config.fromOutside === true) && !request.url.startsWith('/api') && (request.headers.accept ?? '').includes('text/html')

/** Every address of a screen gets the same page, and the program in the browser draws what belongs there. */
function screen(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (!wantsPage(request) || /^\/(files|assets|site-images)\//.test(request.url)) throw new TRPCError({ code: 'NOT_FOUND', message: 'This page could not be found.' })
  if (!existsSync(join(screens, 'index.html')))
    throw new TRPCError({ code: 'NOT_FOUND', message: 'The screens are not built yet. Run "npm run build" and start the program again.' })
  return reply.sendFile('index.html', screens)
}
