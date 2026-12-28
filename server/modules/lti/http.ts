import { createHash } from 'node:crypto'
import { TRPCError } from '@trpc/server'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { type Context, systemContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { limit } from '../../core/limits.ts'
import { userColumns } from '../../core/session.ts'
import { escapeHtml } from '../../core/text.ts'
import { allow, activity as rights, asPerson as withRightsOf } from '../../rights/index.ts'
import { lineItem, Refusal, score, token } from './grade-service.ts'
import { published } from './keys.ts'
import { type Form, message, placed, readHint, redirectsOf, start } from './launch.ts'
import { outcome } from './outcomes.ts'
import { same } from './seal.ts'

export function http(app: FastifyInstance): void {
  // Tools send forms, XML and JSON under several names, and the signature of LTI 1.1 is over the bytes as they came.
  app.removeAllContentTypeParsers()
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 100_000 }, (_, body, done) => done(null, body))

  /** The first step into a tool: a page that sends the signed form at once. */
  app.get(
    '/activities/:id/launch',
    asPerson(async (ctx, request, reply) => {
      const to = found(await placed(ctx, numberIn(request)))
      allow(await rights.view(ctx, to.activity))
      return sendPage(reply, await start(ctx, to))
    }),
  )

  app.get(
    '/lti/keys',
    fromTool((ctx) => published(ctx)),
  )
  app.route({
    method: ['GET', 'POST'],
    url: '/lti/auth',
    config: { fromOutside: true },
    handler: fromTool(async (ctx, request, reply) => sendPage(reply, await welcome(ctx, asked(request)))),
  })
  app.post(
    '/lti/outcomes',
    { config: { fromOutside: true } },
    fromTool(async (ctx, request, reply) => {
      const { status, xml } = await outcome(ctx, bodyOf(request), request.headers.authorization ?? '')
      return reply.code(status).type('application/xml').send(xml)
    }),
  )
  app.post(
    '/lti/token',
    { config: { fromOutside: true } },
    fromTool(async (ctx, request, reply) => {
      reply.header('Cache-Control', 'no-store')
      return token(ctx, asked(request))
    }),
  )
  app.get(
    '/lti/grades/:id',
    fromTool(async (ctx, request, reply) => {
      const item = await lineItem(ctx, request.headers.authorization ?? '', numberIn(request))
      return reply.type('application/vnd.ims.lis.v2.lineitem+json').send(JSON.stringify(item))
    }),
  )
  app.post(
    '/lti/grades/:id/scores',
    { config: { fromOutside: true } },
    fromTool(async (ctx, request) => {
      await score(ctx, request.headers.authorization ?? '', numberIn(request), bodyOf(request).toString('utf8'))
      return {}
    }),
  )
}

/**
 * For the requests of a tool. No cookie counts here: the request itself has to prove who sends it. It stays open during maintenance,
 * because most tools send a score only once.
 */
const fromTool = (work: (ctx: Context, request: FastifyRequest, reply: FastifyReply) => unknown) => async (request: FastifyRequest, reply: FastifyReply) => {
  limit(`lti|${request.routeOptions.url}|${request.ip}`, 300, 60)
  try {
    return await work(systemContext(request.server.db), request, reply)
  } catch (error) {
    if (error instanceof Refusal) return reply.code(error.status).send({ error: error.message })
    throw error
  }
}

/** Empty when nothing was sent. */
const bodyOf = ({ body }: FastifyRequest): Buffer => (Buffer.isBuffer(body) ? body : Buffer.alloc(0))

/** Reads one value of a form, or of the address. Anything but one text is an empty text. */
function asked(request: FastifyRequest): (name: string) => string {
  const values = { ...(request.query as object), ...Object.fromEntries(new URLSearchParams(bodyOf(request).toString('utf8'))) } as Record<string, unknown>
  return (name) => (typeof values[name] === 'string' ? values[name] : '')
}

const wrong = (message: string): never => {
  throw new TRPCError({ code: 'BAD_REQUEST', message })
}

/**
 * The second step of LTI 1.3. The tool sends the browser here and gets the signed message back. It runs without a
 * session: the sealed login hint says who is opening what.
 */
async function welcome(ctx: Context, ask: (name: string) => string): Promise<Form> {
  const hint = readHint(ask('login_hint')) ?? wrong('This link has expired. Go back to the course and open the activity again.')
  const user = found(
    await ctx.db.selectFrom('users').select(userColumns).where('id', '=', hint.user).where('suspended_at', 'is', null).where('erased_at', 'is', null).executeTakeFirst(),
  )
  const to = (await placed(ctx, hint.activity)) ?? missing()
  allow(await rights.view(withRightsOf(ctx, user), to.activity))

  const { tool, activity } = to
  if (tool.version !== '1.3' || hint.client !== tool.client_id || !same(ask('client_id'), tool.client_id)) wrong('The tool sent a wrong client id.')
  // Exactly one of the registered addresses: anywhere else, a stranger could collect the message.
  const url = ask('redirect_uri')
  if (!redirectsOf(tool).includes(url)) wrong('The tool asked for an address that is not registered.')
  const isComplete = ask('scope') === 'openid' && ask('response_type') === 'id_token' && ask('response_mode') === 'form_post' && ask('nonce') !== ''
  if (!isComplete) wrong('The tool sent a request that is not complete.')

  return { title: activity.title, url, fields: { id_token: await message(ctx, to, user, hint.role, ask('nonce')), state: ask('state') } }
}

const script = "document.getElementById('launch').submit()"
/** Everything is off but this one script and the form. */
const policy = [
  "default-src 'none'",
  `script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`,
  'form-action https: http:',
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

/** A page that sends its form at once, or with a button where scripts are off. */
function sendPage(reply: FastifyReply, { title, url, fields }: Form): FastifyReply {
  const inputs = Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
  return reply
    .headers({ 'Cache-Control': 'no-store', 'Content-Security-Policy': policy })
    .type('text/html; charset=utf-8')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body><form id="launch" method="post" action="${escapeHtml(url)}">${inputs.join('')}<noscript><button type="submit">Open ${escapeHtml(title)}</button></noscript></form><script>${script}</script></body></html>`,
    )
}
