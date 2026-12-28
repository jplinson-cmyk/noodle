import { expect, test } from 'vitest'
import { makeKit } from '../kit/index.ts'

test('probe', async () => {
  const t = await makeKit()
  const me = await t.make.user()
  const home = () => t.as(me).home
  const bad: string[] = []
  for (let i = 0; i < 8; i++) {
    await home().createFolder({ parentId: null, name: `f${i}` })
    const parentId = (await home().privateFiles()).folders.find((f) => f.name === `f${i}`)?.id ?? 0
    const upload = await t.http(me).upload('a.pdf', '%PDF-1.4\nx')
    const done = await Promise.allSettled([home().deleteItem({ kind: 'folder', id: parentId }), home().createFolder({ parentId, name: 'in' }), home().addFiles({ folderId: parentId, uploads: [upload] })])
    for (const one of done) if (one.status === 'rejected' && one.reason.code !== 'NOT_FOUND') bad.push(String(one.reason.message).slice(0, 120))
  }
  expect(bad).toEqual([])
})
