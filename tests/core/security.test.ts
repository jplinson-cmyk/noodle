import { type IncomingHttpHeaders, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { config } from '../../server/config.ts'
import { type Kit, makeKit, testPassword } from '../kit/index.ts'

/** The rules of ARCHITECTURE.md, section 6, asked from outside: a server that listens, and requests that no browser would send. */

let t: Kit
let app: FastifyInstance
beforeEach(async () => {
  t = await makeKit()
  app = await buildApp(t.db)
  await app.listen({ host: '127.0.0.1', port: 0 })
})
afterEach(() => app.close())

type Answer = { status: number; headers: IncomingHttpHeaders; body: string }

/** Not fetch(): that does not let a caller choose the Host. */
function send(method: 'GET' | 'POST', path: string, { headers = {}, body = '' }: { headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  const { port } = app.server.address() as AddressInfo
  const own = method === 'POST' ? { origin: config.url.origin, 'content-type': 'application/json' } : {}
  return new Promise((resolve, reject) => {
    const question = request({ host: '127.0.0.1', port, method, path, headers: { host: config.url.host, ...own, ...headers } }, async (answer) => {
      let text = ''
      for await (const part of answer) text += part
      resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: text })
    })
    question.on('error', reject)
    question.end(body)
  })
}

async function logIn(email: string, password = testPassword): Promise<string> {
  const { status, headers } = await send('POST', '/api/accounts.logIn', { body: JSON.stringify({ email, password }) })
  expect(status).toBe(200)
  const cookie = headers['set-cookie']?.find((line) => line.startsWith('noodle_session=')) ?? ''
  expect(cookie).toMatch(/; HttpOnly/)
  expect(cookie).toMatch(/; SameSite=Lax/)
  return cookie.split(';')[0] ?? ''
}
const mine = async (cookie: string) => (await send('GET', '/api/accounts.browsers', { headers: { cookie } })).status

test('another name for this server is refused', async () => {
  for (const host of ['evil.example', 'evil.example:8090', 'localhost.evil.example']) expect((await send('GET', '/up', { headers: { host } })).status, host).toBe(400)
  expect((await send('GET', '/up')).status).toBe(200)
})

test('a page of another site changes nothing, not even with the cookie of somebody', async () => {
  const user = await t.make.user()
  const cookie = await logIn(user.email)
  const logOut = (headers: Record<string, string>) => send('POST', '/api/accounts.logOut', { headers: { cookie, ...headers } })
  for (const origin of ['https://evil.example', 'null', '', `${config.url.origin}.evil.example`]) expect((await logOut({ origin })).status, origin).toBe(403)
  // What a form on another page can send.
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
    expect((await logOut({ 'content-type': type })).status, type).toBe(415)
  }
  // Opening an address is no change.
  expect((await send('GET', '/api/accounts.logOut', { headers: { cookie } })).status).toBe(405)
  expect(await mine(cookie)).toBe(200)

  expect((await logOut({})).status).toBe(200)
  expect(await mine(cookie)).toBe(401)
})

test('a body that is too large is not read to its end', async () => {
  // Refused by what it says of itself: nothing of it was sent yet.
  expect((await send('POST', '/api/accounts.logIn', { headers: { 'content-length': String(5 * 1024 ** 2) } })).status).toBe(413)

  // And one that does not say how long it is, and never ends.
  const { port } = app.server.address() as AddressInfo
  const headers = { host: config.url.host, origin: config.url.origin, 'content-type': 'application/json' }
  const question = request({ host: '127.0.0.1', port, method: 'POST', path: '/api/accounts.logIn', headers })
  const more = setInterval(() => question.write(' '.repeat(256 * 1024)), 5)
  // The server hangs up behind its answer. Somebody who still sends can lose the answer to that.
  const end = await new Promise((resolve) => question.on('response', (answer) => resolve(answer.statusCode)).on('error', () => resolve('hung up'))).finally(() =>
    clearInterval(more),
  )
  question.destroy()
  expect([413, 'hung up']).toContain(end)
})

test('a new password ends every other session at once', async () => {
  const user = await t.make.user()
  const [old, own] = [await logIn(user.email), await logIn(user.email)]
  expect([await mine(old), await mine(own)]).toEqual([200, 200])

  const password = 'A-new-one-77'
  const change = { current_password: testPassword, password, password_confirmation: password }
  const { status, headers } = await send('POST', '/api/accounts.changePassword', { body: JSON.stringify(change), headers: { cookie: own } })
  expect(status).toBe(200)
  const now = headers['set-cookie']?.[0]?.split(';')[0] ?? own
  expect([await mine(old), await mine(now)]).toEqual([401, 200])

  expect((await send('POST', '/api/accounts.logIn', { body: JSON.stringify({ email: user.email, password: testPassword }) })).status).toBe(400)
  expect(await mine(await logIn(user.email, password))).toBe(200)
})

test('what goes wrong says nothing about the inside', async () => {
  for (const answer of [await send('POST', '/api/accounts.logIn', { body: '{"email":' }), await send('GET', '/api/accounts.browsers'), await send('GET', '/api/no.such')]) {
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(answer.status).toBeLessThan(500)
    expect(answer.body).not.toMatch(/node_modules|\.ts\b|stack/)
    expect(answer.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
    expect(answer.headers).not.toHaveProperty('server')
  }
})
