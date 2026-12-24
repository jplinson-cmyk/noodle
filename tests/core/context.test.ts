import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { afterCommit, afterRollback, inTransaction, once } from '../../server/core/context.ts'
import { fieldErrors } from '../../server/core/errors.ts'
import { decrypt, encrypt } from '../../server/core/secret.ts'
import { always, router } from '../../server/core/trpc.ts'
import { type Kit, makeKit } from '../kit/index.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

const add = (ctx: Kit['ctx'], key: string) => ctx.db.insertInto('settings').values({ key, value: '1' }).execute()
const keys = async () => (await t.db.selectFrom('settings').select('key').orderBy('key').execute()).map((row) => row.key)

describe('inTransaction', () => {
  it('saves all or nothing, and says so afterwards', async () => {
    const said: string[] = []
    await inTransaction(t.ctx, async (ctx) => {
      await add(ctx, 'a')
      await afterCommit(ctx, async () => said.push(`saved ${await keys()}`))
      afterRollback(ctx, () => said.push('never'))
      expect(await keys()).toEqual([])
    })
    await expect(
      inTransaction(t.ctx, async (ctx) => {
        await add(ctx, 'b')
        await afterCommit(ctx, () => said.push('never'))
        afterRollback(ctx, () => said.push('undone'))
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    expect(await keys()).toEqual(['a'])
    expect(said).toEqual(['saved a', 'undone'])
  })

  it('takes back only the inner one when that fails', async () => {
    const said: string[] = []
    await inTransaction(t.ctx, async (ctx) => {
      await add(ctx, 'a')
      await afterCommit(ctx, () => said.push('outer'))
      await inTransaction(ctx, async (ctx) => {
        await add(ctx, 'b')
        await afterCommit(ctx, () => said.push('inner'))
        afterRollback(ctx, () => said.push('inner undone'))
        // Also after an error of PostgreSQL, which would end a transaction without savepoints.
        await add(ctx, 'a')
      }).catch(() => said.push('failed'))
      await add(ctx, 'c')
    })
    expect(await keys()).toEqual(['a', 'c'])
    expect(said).toEqual(['inner undone', 'failed', 'outer'])
  })

  it('does at once what waits for nothing', async () => {
    const done = vi.fn()
    await afterCommit(t.ctx, done)
    expect(done).toHaveBeenCalledOnce()
  })
})

it('asks once, and again after a failure', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(7)
  await expect(once(t.ctx, 'n', read)).rejects.toThrow('down')
  expect(await Promise.all([once(t.ctx, 'n', read), once(t.ctx, 'n', read)])).toEqual([7, 7])
  expect(read).toHaveBeenCalledTimes(2)
})

describe('a call of the API', () => {
  const trial = router({
    say: always.input(z.object({ text: z.string().max(5, 'Too long.'), list: z.array(z.string()).optional() })).mutation(({ ctx, input }) => {
      ctx.memo.set('left', 1)
      return input
    }),
    wrong: always.query(() => fieldErrors({ title: 'Used already.' })),
  })

  it('gets text without zero bytes and half letters, and forgets what was read before a change', async () => {
    expect(await trial.createCaller(t.ctx).say({ text: 'a\0b\ud800', list: ['\0c'] })).toEqual({ text: 'ab\ufffd', list: ['c'] })
    expect(t.ctx.memo.size).toBe(0)
  })

  it('says what is wrong with which field', async () => {
    await expect(trial.createCaller(t.ctx).wrong()).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Used already.', cause: { fields: { title: 'Used already.' } } })
    await expect(trial.createCaller(t.ctx).say({ text: 'too long' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('secrets', () => {
  it('can be read again, and not when they were changed', () => {
    const text = 'enrolment key ünï'
    const kept = encrypt(text)
    expect(kept).not.toContain('enrolment')
    expect(encrypt(text)).not.toBe(kept)
    expect(decrypt(kept)).toBe(text)
    const at = kept.length - 5
    expect(() => decrypt(kept.slice(0, at) + (kept[at] === 'A' ? 'B' : 'A') + kept.slice(at + 1))).toThrow('could not be read')
    expect(() => decrypt('nonsense')).toThrow('could not be read')
  })

  it('of Noodle 1 can be read', async () => {
    const { createCipheriv, createHmac, randomBytes } = await import('node:crypto')
    const key = Buffer.from((process.env.APP_KEY as string).slice(7), 'base64')
    const old = (text: string) => {
      const iv = randomBytes(16)
      const cipher = createCipheriv('aes-256-cbc', key, iv)
      const value = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
      const mac = createHmac('sha256', key)
        .update(iv.toString('base64') + value)
        .digest('hex')
      return Buffer.from(JSON.stringify({ iv: iv.toString('base64'), value, mac, tag: '' })).toString('base64')
    }
    expect(decrypt(old('plain'))).toBe('plain')
    // As encrypt() of Laravel wrote a text, with its length in bytes.
    expect(decrypt(old('s:5:"née!";'))).toBe('née!')
    expect(decrypt(old('s:9:"née!";'))).toBe('s:9:"née!";')
  })
})
