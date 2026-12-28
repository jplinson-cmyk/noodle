import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { config } from '../../server/config.ts'
import { refuse } from '../../server/core/errors.ts'
import { files, onDisk } from '../../server/core/files.ts'
import { limit } from '../../server/core/limits.ts'
import { defineModule, install, modules } from '../../server/core/module.ts'
import { settings } from '../../server/core/settings.ts'
import { type Kit, makeKit } from '../kit/index.ts'

// Before the first request, because the app is built then.
const before = [...modules()]
install([
  ...before,
  defineModule({
    name: 'trial',
    http(app) {
      app.get('/trial/breaks', () => Promise.reject(Object.assign(new Error('secret of the program'), { detail: 'somebody@noodle.test' })))
      app.post('/trial/outside', { config: { fromOutside: true } }, async (request) => ({ got: request.body }))
      app.post('/trial/outside/wrong', { config: { fromOutside: true } }, () => refuse('Open it from the course again.'))
      app.get('/trial/who', async (request) => ({ ip: request.ip }))
      app.post('/trial/inside', async () => ({ ok: true }))
    },
  }),
])
afterAll(() => install(before))

let t: Kit
let user: Awaited<ReturnType<Kit['make']['user']>>
beforeEach(async () => {
  t = await makeKit()
  user = await t.make.user()
})
afterEach(() => vi.restoreAllMocks())

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

describe('every answer', () => {
  it('says what the browser may never do', async () => {
    const answer = await t.http(null).get('/up')
    expect(answer.json()).toEqual({ ok: true })
    expect(answer.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'same-origin' })
    const policy = String(answer.headers['content-security-policy'])
    expect(policy).toContain("script-src 'self';")
    expect(policy).not.toContain('unsafe')
    expect(answer.headers).not.toHaveProperty('strict-transport-security')
    expect(answer.headers).not.toHaveProperty('x-powered-by')
  })

  it('is only for the name of the site', async () => {
    const wrong = await t.http(null).get('/up', { host: 'evil.example' })
    expect([wrong.statusCode, wrong.headers['content-security-policy'] !== undefined]).toEqual([400, true])
    expect((await t.http(null).get('/up', { host: '127.0.0.1:8090' })).statusCode).toBe(200)
  })

  it('has one form when something is wrong, without anything from inside', async () => {
    const json = { accept: 'application/json' }
    const broken = await t.http(null).get('/trial/breaks', json)
    expect(broken.statusCode).toBe(500)
    expect(broken.json()).toEqual({ message: 'Something went wrong on our side. Please try again.', data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } })
    expect((await t.http(null).get('/nowhere', json)).json().data.httpStatus).toBe(404)
    const page = await t.http(null).get('/trial/breaks')
    expect(page.headers['content-type']).toContain('text/html')
    expect(page.body).not.toContain('secret of the program')

    const api = await t.http(null).get('/api/core.course?input=%7B%22courseId%22%3A1%7D')
    expect(api.statusCode).toBe(401)
    expect(api.json().error).toMatchObject({ message: 'Log in first.', data: { code: 'UNAUTHORIZED', httpStatus: 401 } })
    expect(api.json().error.data).not.toHaveProperty('stack')
    const form = await t.http(user).get('/api/core.course?input=%7B%22courseId%22%3A%22x%22%7D')
    expect(form.statusCode).toBe(400)
    expect(Object.keys(form.json().error.data.fields)).toEqual(['courseId'])
  })

  it('stops somebody who asks far too much', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    for (let i = 0; i < 6000; i++) limit('requests|127.0.0.1', 6000, 60)
    const answer = await t.http(null).get('/up', { accept: 'application/json' })
    expect(answer.statusCode).toBe(429)
    expect(answer.headers['retry-after']).toBe('60')
    expect(answer.json()).toMatchObject({ message: 'That was a lot in a short time. Wait 60 seconds, then try again.', data: { wait: 60 } })
  })
})

describe('a change', () => {
  it('comes only from a page of this site', async () => {
    const send = async (headers: Record<string, string>) => (await t.http(user).post('/trial/inside', {}, headers)).statusCode
    expect(await send({})).toBe(200)
    expect(await send({ origin: 'https://evil.example' })).toBe(403)
    expect(await send({ origin: 'null' })).toBe(403)
    expect(await send({ origin: '' })).toBe(403)
    expect(await send({ origin: 'http://localhost:5173' })).toBe(200)
    const production = vi.spyOn(config, 'production', 'get' as never).mockReturnValue(true as never)
    expect(await send({ origin: 'http://localhost:5173' })).toBe(403)
    production.mockRestore()
  })

  it('from another program is for routes that say so', async () => {
    expect((await t.http(null).post('/trial/outside', { a: 1 }, { origin: 'https://tool.example' })).json()).toEqual({ got: { a: 1 } })
  })

  it('from another site in the browser of a person is refused with a page', async () => {
    const send = async (accept: string) => t.http(null).post('/trial/outside/wrong', {}, { origin: 'https://tool.example', accept })
    expect((await send('text/html,*/*')).body).toContain('<h1>Open it from the course again.</h1>')
    expect((await send('application/json')).json().message).toBe('Open it from the course again.')
  })

  it('of the API is JSON and of a sensible size', async () => {
    const http = t.http(user)
    expect((await http.post('/api/core.start', {}, { 'content-type': 'text/plain' })).statusCode).toBe(415)
    expect((await http.post('/trial/inside', { text: 'x'.repeat(5 * 1024 ** 2) })).statusCode).toBe(413)
    expect((await http.post('/api/upload', {})).statusCode).toBe(415)
  })
})

describe('an upload', () => {
  const store = async (name: string, content: string | Buffer, person = user) => {
    const upload = await t.http(person).upload(name, content)
    const ctx = { ...t.ctx, user: person, session: {} } as never
    return files.store(ctx, { to: ['user', person.id], collection: 'avatar', upload })
  }

  it('is for people who are logged in', async () => {
    await expect(t.http(null).upload('a.txt', 'hello')).rejects.toThrow('401')
    await expect(t.http(user).upload('a.txt', 'hello')).resolves.toBeTypeOf('string')
  })

  it('stops at the limit of the site, and leaves nothing behind', async () => {
    await settings.change(t.ctx, { max_upload_mb: 1 })
    await expect(t.http(user).upload('big.txt', 'x'.repeat(1024 ** 2 + 1))).rejects.toThrow('big.txt is too large.')
    expect(readdirSync(path.join(config.storage, 'uploads'))).toEqual([])
    await expect(t.http(user).upload('fits.txt', 'x'.repeat(1024 ** 2))).resolves.toBeTypeOf('string')
    const admin = await t.make.administrator()
    await expect(t.http(admin).upload('backup.zip', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(1024 ** 2)]))).resolves.toBeTypeOf('string')
  })

  it('can be opened by its owner: a picture in the browser, anything else as a download', async () => {
    const picture = await store('me.png', png)
    const shown = await t.http(user).get(`/files/${picture.id}`)
    expect(shown.statusCode).toBe(200)
    expect(shown.rawPayload.equals(png)).toBe(true)
    expect(shown.headers).toMatchObject({
      'content-type': 'image/png',
      'content-disposition': "inline; filename*=UTF-8''me.png",
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
    })
    expect(shown.headers['content-security-policy']).toContain('sandbox')
    expect((await t.http(user).get(`/files/${picture.id}/download`)).headers['content-disposition']).toMatch(/^attachment/)
    expect((await t.http(user).get(`/files/${picture.id}/play`)).statusCode).toBe(404)

    const text = await store("ünsere 'Notizen'.txt", 'hello')
    expect((await t.http(user).get(`/files/${text.id}`)).headers['content-disposition']).toBe("attachment; filename*=UTF-8''%C3%BCnsere%20%27Notizen%27.txt")
    expect((await t.http(null).get(`/files/${picture.id}`)).headers.location).toBe(`/login?next=${encodeURIComponent(`/files/${picture.id}`)}`)
    expect((await t.http(user).get('/files/abc')).statusCode).toBe(404)
    expect((await t.http(user).get('/files/999')).statusCode).toBe(404)
    rmSync(onDisk(picture.path))
    const lost = await t.http(user).get(`/files/${picture.id}`, { accept: 'application/json' })
    expect([lost.statusCode, lost.headers['content-disposition']]).toEqual([404, undefined])
  })

  it('that is a video plays in parts', async () => {
    const video = await store('film.mp4', Buffer.concat([Buffer.from('\0\0\0\x20ftypisom'), Buffer.alloc(1000, 7)]))
    const part = await t.http(user).get(`/files/${video.id}/play`, { range: 'bytes=100-199' })
    expect(part.statusCode).toBe(206)
    expect(part.rawPayload).toHaveLength(100)
    expect(part.headers['content-range']).toBe('bytes 100-199/1012')
  })
})

describe('the pictures of the site', () => {
  it('are open to everybody, during maintenance too', async () => {
    mkdirSync(path.join(config.storage, 'site'), { recursive: true })
    writeFileSync(path.join(config.storage, 'site/x.png'), png)
    await settings.change(t.ctx, { logo: 'site/x.png', maintenance_mode: true, maintenance_message: 'Back at **five**.' })
    const answer = await t.http(null).get('/site-images/logo')
    expect([answer.statusCode, answer.headers['content-type'], answer.headers['cache-control']]).toEqual([200, 'image/png', 'public, max-age=604800'])
    expect((await t.http(null).get('/site-images/favicon')).statusCode).toBe(404)
    expect((await t.http(null).get('/site-images/constructor')).statusCode).toBe(404)

    const closed = await t.http(user).get('/files/1', { accept: 'application/json' })
    expect([closed.statusCode, closed.json().message, closed.headers['retry-after']]).toEqual([503, 'Back at **five**.', '600'])
    const start = (await t.as(null).core.start()) as { site: { logo: string; maintenance: unknown } }
    expect(start.site).toMatchObject({ maintenance: { on: true, at: null, message: 'Back at **five**.' } })
    expect(start.site.logo).toMatch(/^\/site-images\/logo\?v=[0-9a-f]{8}$/)
  })
})

describe('core.start and core.course', () => {
  it('give the page its frame', async () => {
    const course = await t.make.course({ title: 'Astronomy', code: 'AS1' })
    const people = await t.everybody(course)
    const start = await t.as(people.student).core.start()
    expect(start.person).toMatchObject({ id: people.student.id, isAdmin: false, managesSite: false, next: null, picture: null })
    expect(JSON.stringify(start)).not.toContain('password')
    expect((await t.as(null).core.start()).person).toBeNull()
    expect(await t.as(people.teacher).core.course({ courseId: course.id })).toMatchObject({ title: 'Astronomy', code: 'AS1', canEdit: true })
    expect((await t.as(people.student).core.course({ courseId: course.id })).canEdit).toBe(false)
    await people.expectRights((api) => api.core.course({ courseId: course.id }), {
      guest: 'login',
      stranger: 404,
      student: 'ok',
      otherStudent: 'ok',
      assistant: 'ok',
      teacher: 'ok',
      manager: 'ok',
      administrator: 'ok',
    })
  })
})

it('believes a web server in front about the visitor, and with * the one that connects', async () => {
  const visitor = async (proxies: string[]) => {
    config.proxies = proxies
    const app = await buildApp(t.db)
    try {
      const { host } = config.url
      return (await app.inject({ url: '/trial/who', headers: { host, 'x-forwarded-for': '203.0.113.9, 198.51.100.7' } })).json().ip
    } finally {
      config.proxies = []
      await app.close()
    }
  }
  expect(await visitor([])).toBe('127.0.0.1')
  expect(await visitor(['10.0.0.1'])).toBe('127.0.0.1')
  expect(await visitor(['127.0.0.1'])).toBe('198.51.100.7')
  // Not the first one: the visitor may have written that.
  expect(await visitor(['*'])).toBe('198.51.100.7')
})

it('sends the screens for every other address', async () => {
  // Built or not: a page, never kept by the browser. 404 says that the screens are not built.
  for (const address of ['/', '/?a=/', '/courses/5?tab=grades', '/courses/', '/assets']) {
    const answer = await t.http(null).get(address)
    expect([200, 404], address).toContain(answer.statusCode)
    expect(answer.headers['content-type'], address).toContain('text/html')
    expect(answer.headers['cache-control'], address).toMatch(/no-cache|no-store/)
  }
  expect((await t.http(null).get('/assets/gone.js')).statusCode).toBe(404)
  expect((await t.http(null).get('/%2e%2e/package.json')).body).not.toContain('"dependencies"')
})
