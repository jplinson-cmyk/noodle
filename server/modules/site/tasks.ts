import { audit } from '../../core/audit.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { missing } from '../../core/errors.ts'
import { enqueue, type Job, plannedJobs } from '../../core/jobs.ts'
import { all } from '../../core/module.ts'

/** What the server does by the clock, how the last run went, and doing one now. */

/** Where the name of a job says little, the words of Noodle 1 stand. */
const labels: Record<string, string> = {
  'accounts.expire-exports': 'Delete old copies of personal data',
  'accounts.old-sessions': 'Old sessions',
  'old-page-views': 'Delete old log entries',
}

const label = (name: string): string => {
  if (labels[name]) return labels[name]
  const words = name.replace(/[-._]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** When a line such as "10 0 * * *" fits next, in UTC. Null for one that also looks at the day: no job of the program does. */
export function nextRun(cron: string, now = Date.now()): Date | null {
  const [minutes = '', hours = '', ...days] = cron.split(' ')
  if (days.join(' ') !== '* * *') return null
  const fits = (part: string, value: number) => part === '*' || (part.startsWith('*/') ? value % Number(part.slice(2)) === 0 : Number(part) === value)
  const minute = 60_000
  for (let next = Math.floor(now / minute) * minute + minute; next <= now + 24 * 60 * minute; next += minute) {
    const at = new Date(next)
    if (fits(minutes, at.getUTCMinutes()) && fits(hours, at.getUTCHours())) return at
  }
  return null
}

/** The worker did something in the last day. A site where nothing is planned any more has no reminders, no backups and no clean-up. */
export const workerRuns = async (ctx: Context): Promise<boolean> =>
  (await ctx.db
    .selectFrom('scheduled_runs')
    .select('id')
    .where('started_at', '>=', new Date(Date.now() - 24 * 3600 * 1000))
    .limit(1)
    .executeTakeFirst()) !== undefined

const stateOf = ({ ok, started_at }: { ok: boolean | null; started_at: Date }, { minutes = 10 }: Pick<Job, 'minutes'>): 'done' | 'failed' | 'running' | 'cut off' => {
  if (ok !== null) return ok ? 'done' : 'failed'
  // A PC that was switched off in the middle writes no end.
  return started_at.getTime() < Date.now() - minutes * 60_000 ? 'cut off' : 'running'
}

export async function taskList(ctx: PersonContext) {
  const runs = await ctx.db
    .selectFrom('scheduled_runs')
    .select(['task', 'started_at', 'ok', 'output'])
    .where('id', 'in', (e) =>
      e
        .selectFrom('scheduled_runs')
        .select((of) => of.fn.max('id').as('id'))
        .groupBy('task'),
    )
    .execute()
  const last = new Map(runs.map((run) => [run.task, run]))
  const jobs = new Map(all('jobs').map((job) => [job.name, job]))
  const tasks = plannedJobs().map(({ name, when }) => {
    const job = jobs.get(name) as Job
    const run = last.get(name)
    return {
      name,
      label: label(name),
      when,
      next: nextRun(job.every as string),
      last: run ? { at: run.started_at, state: stateOf(run, job), output: run.output } : null,
    }
  })
  return { quiet: !(await workerRuns(ctx)), tasks: tasks.sort((one, other) => one.label.localeCompare(other.label)) }
}

/** False: it waits or runs already. */
export async function runTask(ctx: PersonContext, name: string): Promise<boolean> {
  if (!plannedJobs().some((job) => job.name === name)) missing()
  const started = await enqueue(ctx, name)
  if (started) await audit(ctx, 'task.started', { data: { task: name } })
  return started
}
