import Fastify from 'fastify'
import { expect, it } from 'vitest'
import { modules } from '../../server/core/module.ts'
import '../../server/modules/index.ts'
import { fromServer } from '../../shared/from-server.ts'

it('knows every address that no screen answers', async () => {
  const app = Fastify()
  const addresses = new Set<string>()
  app.addHook('onRoute', ({ url }) => void addresses.add(url.replaceAll(/:[a-z]+/gi, '7').replace('*', 'a.png')))
  for (const module of modules()) if (module.http) await app.register(async (own) => module.http?.(own))
  await app.ready()
  expect(addresses.size).toBeGreaterThan(20)
  // A new one belongs in shared/from-server.ts.
  expect([...addresses].filter((address) => !fromServer.test(address))).toEqual([])
  expect(fromServer.test('/files/7?download=1')).toBe(true)
})

it('leaves the screens to the browser', () => {
  for (const address of ['/', '/courses/7/grades/export-options', '/calendar/export', '/courses/7/questions/export', '/activities/7', '/my/files', '/apiary'])
    expect(fromServer.test(address), address).toBe(false)
})
