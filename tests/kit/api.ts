import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { apiRouter } from '../../server/app.ts'
import { config } from '../../server/config.ts'
import type { Db } from '../../server/db/client.ts'
import type { AppRouter } from '../../server/modules/index.ts'
import { agent, type Browser, contextFor } from './session.ts'

/** The whole API as one person calls it: api.assignments.submit({ ... }). */
export type Api = ReturnType<AppRouter['createCaller']>

/** Whole requests, through everything the server does with them. */
export type Http = {
  /** As if the address was opened in the browser: get('/files/3/download'). */
  get(url: string, headers?: Record<string, string>): Promise<LightMyRequestResponse>
  /** JSON from a page of this site. Other headers, such as another origin, take the place of those. */
  post(url: string, body?: unknown, headers?: Record<string, string>): Promise<LightMyRequestResponse>
  /** The first half of an upload. Gives the note that a form then sends along. */
  upload(name: string, content: string | Buffer): Promise<string>
}

/** Every call is a request of its own: who asks is read again from the cookie, as the server does it. */
export function apiFor(db: Db, browser: Browser): Api {
  const at = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_, name) => (name === 'then' ? undefined : at([...path, String(name)])),
      apply: async (_, __, [input]) => {
        let call: unknown = apiRouter().createCaller(await contextFor(db, browser))
        for (const name of path) call = (call as Record<string, unknown>)[name]
        return (call as (input: unknown) => Promise<unknown>)(input)
      },
    })
  return at([]) as Api
}

export function httpFor(app: () => Promise<FastifyInstance>, browser: Browser): Http {
  const { host, origin } = config.url
  async function send(method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: string | Buffer) {
    await browser.ready
    const answer = await (await app()).inject({
      method,
      url,
      headers: { host, 'user-agent': agent, ...headers },
      cookies: browser.cookies,
      ...(payload !== undefined && { payload }),
    })
    for (const { name, value } of answer.cookies) {
      if (value === '') delete browser.cookies[name]
      else browser.cookies[name] = value
    }
    return answer
  }
  return {
    get: (url, headers) => send('GET', url, { accept: 'text/html', ...headers }),
    post: (url, body, headers) => send('POST', url, { origin, 'content-type': 'application/json', ...headers }, JSON.stringify(body ?? {})),
    async upload(name, content) {
      const form = new FormData()
      form.append('file', new Blob([content as BlobPart]), name)
      const whole = new Response(form)
      const type = whole.headers.get('content-type') as string
      const answer = await send('POST', '/api/upload', { origin, 'content-type': type }, Buffer.from(await whole.arrayBuffer()))
      if (answer.statusCode !== 200) throw new Error(`${answer.statusCode}: ${answer.body}`)
      return answer.json().upload
    },
  }
}
