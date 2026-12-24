import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { inTransaction } from '../../server/core/context.ts'
import { defineJob, enqueue, inWords, plannedJobs, runJob, startWorker } from '../../server/core/jobs.ts'
import { defineModule, install, modules } from '../../server/core/module.ts'
import { type Kit, makeKit } from '../kit/index.ts'

const did = vi.fn()
const failed = vi.fn()
let open = true
const trial = defineModule({
  name: 'trial',
  jobs: [
    defineJob({ name: 'trial.say', data: z.object({ text: z.string() }), run: async (_, { text }) => did(text) }),
    defineJob({ name: 'trial.chain', run: (ctx) => enqueue(ctx, 'trial.say', { text: 'after' }) }),
    defineJob({
      name: 'trial.breaks',
      run: () => Promise.reject(Object.assign(new Error('broken'), { detail: 'Key (email)=(somebody@noodle.test)' })),
      failed: async () => failed(),
    }),
    defineJob({ name: 'trial-planned', every: '*/5 * * * *', when: async () => open, run: async () => did('planned') }),
    defineJob({ name: 'trial-planned-breaks', every: '0 3 * * *', run: () => Promise.reject(new Error('no disk')) }),
  ],
})
const before = [...modules()]
afterAll(() => install(before))

let t: Kit
beforeEach(async () => {
  t = await makeKit()
  install([...before.filter((module) => module.name !== 'trial'), trial])
  open = true
  did.mockClear()
  failed.mockClear()
})

describe('enqueue', () => {
  it('writes the work with the change around it, or not at all', async () => {
    await inTransaction(t.ctx, (ctx) => enqueue(ctx, 'trial.say', { text: 'yes' }))
    await inTransaction(t.ctx, async (ctx) => {
      await enqueue(ctx, 'trial.say', { text: 'no' })
      throw new Error('taken back')
    }).catch(() => {})
    await enqueue(t.ctx, 'trial.chain')
    expect(await t.jobs.all()).toEqual(['trial.say', 'trial.chain', 'trial.say'])
    expect(did.mock.calls).toEqual([['yes'], ['after']])
  })

  it('refuses unknown work and wrong data', async () => {
    await expect(enqueue(t.ctx, 'trial.nothing')).rejects.toThrow('There is no job')
    await expect(enqueue(t.ctx, 'trial.say', { text: 5 })).rejects.toThrow()
  })

  it('drops what waits already, and waits for its time', async () => {
    expect(await enqueue(t.ctx, 'trial.say', { text: '1' }, { once: 'course 1' })).toBe(true)
    expect(await enqueue(t.ctx, 'trial.say', { text: '2' }, { once: 'course 1' })).toBe(false)
    expect(await enqueue(t.ctx, 'trial.say', { text: '3' }, { once: 'course 2' })).toBe(true)
    await enqueue(t.ctx, 'trial.say', { text: 'later' }, { at: new Date(Date.now() + 60_000) })
    await t.jobs.all()
    expect(did.mock.calls.flat().sort()).toEqual(['1', '3'])
  })
})

it('tells a job that failed for good, and leaves out what somebody typed', async () => {
  const error = await runJob(t.db, { job: 'trial.breaks' }, true).catch((error) => error)
  expect(error.message).toBe('broken')
  expect(error).not.toHaveProperty('detail')
  expect(failed).toHaveBeenCalledOnce()
  await runJob(t.db, { job: 'trial.breaks' }, false).catch(() => {})
  expect(failed).toHaveBeenCalledOnce()
})

it('notes every run of planned work', async () => {
  await runJob(t.db, { job: 'trial-planned' })
  await runJob(t.db, { job: 'trial-planned-breaks' })
  open = false
  await runJob(t.db, { job: 'trial-planned' })
  const runs = await t.db.selectFrom('scheduled_runs').selectAll().orderBy('id').execute()
  expect(runs.map((run) => [run.task, run.ok, run.output, run.finished_at !== null])).toEqual([
    ['trial-planned', true, null, true],
    ['trial-planned-breaks', false, 'no disk', true],
  ])
  // "Run now" counts always, but not twice at once.
  expect([await enqueue(t.ctx, 'trial-planned'), await enqueue(t.ctx, 'trial-planned')]).toEqual([true, false])
  expect(await t.jobs.all()).toEqual(['trial-planned'])
  expect(did).toHaveBeenCalledTimes(2)
  expect(plannedJobs()).toContainEqual({ name: 'trial-planned', when: 'Every 5 minutes' })
  expect(['* * * * *', '0 * * * *', '5 17 * * *', '0 0 1 * *'].map(inWords)).toEqual(['Every minute', 'Every hour at 0 minutes past', 'Every day at 17:05 UTC', '0 0 1 * *'])
})

it('is done by the worker, which plans what the modules ask for', async () => {
  await enqueue(t.ctx, 'trial.say', { text: 'by the worker' })
  const worker = await startWorker(t.db)
  try {
    await vi.waitFor(() => expect(did).toHaveBeenCalledWith('by the worker'), { timeout: 10_000, interval: 100 })
    const { rows } = await import('kysely').then(({ sql }) => sql<{ key: string; cron: string }>`select key, cron from pgboss.schedule`.execute(t.db))
    expect(rows).toContainEqual({ key: 'trial-planned', cron: '*/5 * * * *' })
  } finally {
    await worker.stop()
  }
})
