import { sql } from 'kysely'
import { fromKysely, getConstructionPlans, PgBoss, type Queue } from 'pg-boss'
import type { Db } from './client.ts'

/** Work by the kind of wait. A job says itself how long it may take and how often it is tried. */
const kinds = {
  jobs: { policy: 'standard' },
  /** Takes minutes, and must not hold up the emails. */
  slow: { policy: 'standard' },
  /** Asked for often, done once: a second one with the same key is dropped while the first still waits. */
  once: { policy: 'short' },
  /** By the clock. Never twice at the same time. */
  planned: { policy: 'exclusive' },
} as const satisfies Record<string, Pick<Queue, 'policy'>>

export type QueueName = keyof typeof kinds
export const queues = Object.keys(kinds) as QueueName[]

/** The part of pg-boss that writes jobs, on a connection or transaction of ours. */
export const bossOn = (db: Db): PgBoss => new PgBoss({ db: fromKysely(db), migrate: false, supervise: false, schedule: false })

/** Makes the tables of pg-boss in a new database. The worker keeps them up to date. */
export async function installQueues(db: Db): Promise<void> {
  const { rows } = await sql<{ there: boolean }>`select to_regclass('pgboss.version') is not null as there`.execute(db)
  if (!rows[0]?.there) await sql.raw(getConstructionPlans('pgboss')).execute(db)

  const boss = bossOn(db)
  const known = new Set((await boss.getQueues()).map((queue) => queue.name))
  for (const name of queues) {
    // Data of a job can name people, so it does not stay.
    if (!known.has(name)) await boss.createQueue(name, { ...kinds[name], deleteAfterSeconds: 24 * 3600 })
  }
}
