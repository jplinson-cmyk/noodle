import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { config } from '../../config.ts'
import type { Db } from '../../db/client.ts'
import { stateText, switchOff } from './state.ts'

/**
 * Code that was loaded cannot be taken out again, so after a change of the plugins the program starts anew. The process that somebody started
 * stays, and the program itself runs in a second one inside it. That one ends when addons/state.json is another than when it began, and the
 * first starts it again. The web program and the worker both do this, each for itself.
 */
const mark = 'NOODLE_INSIDE'
export const isInside = process.env[mark] === '1'

/** Another one after every start: how the page Add-ons sees that the program is back. */
export const boot = randomUUID()

const longestLoad = 30_000

/** The outer process. Never comes back. */
export async function supervise(db: Db): Promise<never> {
  await db.destroy()
  let stopping = false
  let stop = () => {}

  const run = () => {
    const before = stateText()
    let loading: string | null = null
    let late: NodeJS.Timeout | undefined
    const program = fork(process.argv[1] as string, process.argv.slice(2), { env: { ...process.env, [mark]: '1' } })
    // When this one ends in whatever way, the other hears that the line is gone, and ends too.
    stop = () => void (program.connected && program.disconnect())

    program.on('message', (message: { loading: string | null }) => {
      loading = message.loading
      clearTimeout(late)
      if (!loading) return
      late = setTimeout(() => {
        switchOff(loading as string, 'It did not finish loading.')
        loading = null
        program.kill('SIGKILL')
      }, longestLoad)
    })
    program.on('exit', (code) => {
      clearTimeout(late)
      // When another one was switched off since the start, that one can be to blame: it is tried once more without it.
      if (loading && !stopping && stateText() === before) switchOff(loading, 'It stopped the program while it was loading.')
      if (!stopping && stateText() !== before) run()
      else process.exit(code ?? 1)
    })
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      stopping = true
      stop()
    })
  }
  run()
  return new Promise(() => {})
}

/** Tells the outer process which plugin is being loaded, for when that is the last thing this one does. */
export const say = (loading: string | null): Promise<void> => new Promise((done) => (process.send ? process.send({ loading }, () => done()) : done()))

/** In the program itself, once everything is loaded. */
export function followChanges(): void {
  const known = stateText()
  let stopping = false
  // Page requests that are on their way are finished first, but nobody waits for the longest download. The worker finishes its jobs.
  const patience = path.basename(process.argv[1] ?? '') === 'worker.ts' ? 60_000 : 10_000
  const stop = () => {
    if (stopping) return
    setTimeout(() => process.exit(1), patience).unref()
    process.emit('SIGTERM', 'SIGTERM')
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stopping = true
      // main.ts and worker.ts listen themselves as soon as they are ready.
      if (process.listenerCount(signal) === 0) process.exit(0)
    })
  }
  process.once('disconnect', stop)
  setInterval(() => stateText() !== known && stop(), 1000).unref()
}

/** A mistake outside of any request ends the whole program. If it came from a plugin, the program starts again without it. Before the first is loaded. */
export function watchPlugins(): void {
  const folder = `${pathToFileURL(config.addonsFolder).href}/`
  process.on('uncaughtExceptionMonitor', (error) => {
    const id = error?.stack?.split(folder)[1]?.split('/')[0]
    if (id) switchOff(id, `It stopped the program: ${error.message}`, error)
  })
}
