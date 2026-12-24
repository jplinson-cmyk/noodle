import { fromKysely, type JobWithMetadata, PgBoss } from 'pg-boss'
import type { z } from 'zod'
import { config } from '../config.ts'
import type { Db } from '../db/client.ts'
import { bossOn, type QueueName, queues } from '../db/queues.ts'
import { type Context, systemContext } from './context.ts'
import { log, safeError } from './log.ts'
import { all } from './module.ts'

export type Job<Data = any> = {
  /** 'backups.course'. A planned job of Noodle 1 keeps its name, because the list of runs has it. */
  name: string
  data?: z.ZodType<Data>
  run: (ctx: Context, data: Data) => Promise<unknown>
  /** After the last try, for a status that would stay on "busy". */
  failed?: (ctx: Context, data: Data) => Promise<unknown>
  /** How often it is tried. 3 unless said otherwise; 1 when a second time does harm. */
  tries?: number
  /** The longest it may take: 10 unless said otherwise. More than 10 puts it with the slow ones. */
  minutes?: number
  /** Planned: a cron line in UTC, such as '*\/5 * * * *'. */
  every?: string
  /** Planned: asked each time. When it says no, nothing is run and nothing is noted. */
  when?: (ctx: Context) => Promise<boolean>
}

export const defineJob = <Schema extends z.ZodType = z.ZodUndefined>(
  job: Omit<Job, 'data' | 'run' | 'failed'> & {
    data?: Schema
    run: (ctx: Context, data: z.infer<Schema>) => Promise<unknown>
    failed?: (ctx: Context, data: z.infer<Schema>) => Promise<unknown>
  },
): Job => job as Job

const find = (name: string): Job | undefined => all('jobs').find((job) => job.name === name)

/** asked: somebody pressed "Run now", so `when` does not count. */
type Sent = { job: string; data?: unknown; asked?: boolean }
const writers = new WeakMap<Db, PgBoss>()

/** Work for later, by the worker. Written in the same transaction as the change around it, so it is never done for something that was taken back. */
export async function enqueue(
  ctx: Context,
  name: string,
  data?: unknown,
  /** at: not before this moment. once: dropped while another one with this key waits; say what makes it the same work. */
  { at, once }: { at?: Date | null; once?: string } = {},
): Promise<boolean> {
  const job = find(name)
  if (!job) throw new Error(`There is no job ${name}.`)
  const queue: QueueName = job.every ? 'planned' : once ? 'once' : (job.minutes ?? 10) > 10 ? 'slow' : 'jobs'

  let boss = writers.get(ctx.db)
  if (!boss) {
    boss = bossOn(ctx.db)
    writers.set(ctx.db, boss)
  }
  const id = await boss.send(queue, { job: name, data: job.data?.parse(data), ...(job.every && { asked: true }) } satisfies Sent, {
    db: fromKysely(ctx.db),
    ...optionsOf(job),
    ...(at && at.getTime() > Date.now() && { startAfter: at }),
    ...(queue === 'once' && { singletonKey: `${name} ${once}` }),
    ...(queue === 'planned' && { singletonKey: name }),
  })
  return id !== null
}

const optionsOf = (job: Job) => ({
  retryLimit: (job.tries ?? (job.every ? 1 : 3)) - 1,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: (job.minutes ?? 10) * 60,
})

/** Runs one job now: what the worker does with each, and a test with runJob(db, { job: 'name', data }). */
export async function runJob(db: Db, { job: name, data, asked }: Sent, lastTry = true): Promise<void> {
  const job = find(name)
  if (!job) return log.warn(`The job ${name} is not known. Is its plugin turned off?`)
  const ctx = systemContext(db)
  if (job.every) return asked || !job.when || (await job.when(ctx)) ? runPlanned(ctx, job) : undefined

  try {
    await job.run(ctx, job.data?.parse(data))
  } catch (error) {
    log.error(`The job ${name} failed.`, { error })
    if (lastTry) await job.failed?.(systemContext(db), data)
    // pg-boss keeps what it gets here, and the details of an error of the database are what somebody typed.
    throw safeError(error)
  }
}

/** Every run of a planned job is noted in scheduled_runs, for the page "Scheduled tasks". */
async function runPlanned(ctx: Context, job: Job): Promise<void> {
  const run = await ctx.db.insertInto('scheduled_runs').values({ task: job.name, started_at: new Date() }).returning('id').executeTakeFirstOrThrow()
  const finish = (ok: boolean, output: string | null) => ctx.db.updateTable('scheduled_runs').set({ finished_at: new Date(), ok, output }).where('id', '=', run.id).execute()

  try {
    await job.run(ctx, undefined)
    await finish(true, null)
  } catch (error) {
    log.error(`The planned job ${job.name} failed.`, { error })
    await finish(false, safeError(error).message.slice(0, 4000))
  }
}

/** The planned jobs of this site with the words for their time. Start one now with enqueue(ctx, name): false means that it waits or runs already. */
export const plannedJobs = () => all('jobs').flatMap((job) => (job.every ? [{ name: job.name, when: inWords(job.every) }] : []))

export function inWords(cron: string): string {
  const [, minutes] = /^\*\/(\d+) \* \* \* \*$/.exec(cron) ?? []
  const [, past] = /^(\d+) \* \* \* \*$/.exec(cron) ?? []
  const [, minute, hour] = /^(\d+) (\d+) \* \* \*$/.exec(cron) ?? []
  if (cron === '* * * * *') return 'Every minute'
  if (minutes) return `Every ${minutes} minutes`
  if (past) return `Every hour at ${past} minutes past`
  if (minute && hour) return `Every day at ${hour.padStart(2, '0')}:${minute.padStart(2, '0')} UTC`
  return cron
}

/** For tests: does everything that waits, and what that asks for, and gives the names in order. */
export async function runWaiting(db: Db): Promise<string[]> {
  const boss = bossOn(db)
  const done: string[] = []
  for (;;) {
    const before = done.length
    for (const queue of queues) {
      for (const job of await boss.fetch<Sent>(queue, { batchSize: 100 })) {
        await boss.complete(queue, job.id)
        done.push(job.data.job)
        await runJob(db, job.data)
      }
    }
    if (done.length === before) return done
  }
}

/** Does the work of all queues until stop() is called. Plans what has `every`. */
export async function startWorker(db: Db): Promise<{ stop: () => Promise<void> }> {
  const boss = new PgBoss({ ...config.database, max: 4 })
  boss.on('error', (error) => log.error('The queue has a problem.', { error }))
  await boss.start()

  for (const queue of queues) {
    await boss.work(queue, { includeMetadata: true, localConcurrency: queue === 'slow' ? 1 : 3 }, async ([job]: JobWithMetadata<Sent>[]) => {
      if (job) await runJob(db, job.data, job.retryCount >= job.retryLimit)
    })
  }

  const planned = all('jobs').filter((job) => job.every)
  for (const { name, key } of await boss.getSchedules()) if (!planned.some((job) => job.name === key)) await boss.unschedule(name, key)
  for (const job of planned) {
    await boss.schedule('planned', job.every as string, { job: job.name } satisfies Sent, { key: job.name, singletonKey: job.name, tz: 'UTC', ...optionsOf(job) })
  }
  return { stop: () => boss.stop({ graceful: true, timeout: 30_000 }) }
}
