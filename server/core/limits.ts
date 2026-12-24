import { TRPCError } from '@trpc/server'

/** shortcut: counted in the memory of this program, so a restart forgets it. Move it to the database when more than one web program runs. */
const counters = new Map<string, { count: number; until: number }>()

function current(key: string) {
  const counter = counters.get(key)
  return counter && counter.until > Date.now() ? counter : null
}

/** Seconds to wait, or 0 when there is room. */
export function waitFor(key: string, max: number): number {
  const counter = current(key)
  return counter && counter.count >= max ? Math.ceil((counter.until - Date.now()) / 1000) : 0
}

/** Counts one. The time starts at the first and is not made longer by the next ones. */
export function hit(key: string, seconds: number): void {
  const counter = current(key)
  if (counter) counter.count++
  else {
    if (counters.size >= 10_000) for (const [old, { until }] of counters) if (until <= Date.now()) counters.delete(old)
    counters.set(key, { count: 1, until: Date.now() + seconds * 1000 })
  }
}

export const forget = (key: string): void => void counters.delete(key)

export function tooMany(seconds: number, message = 'That was a lot in a short time.'): never {
  const wait = seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`
  throw Object.assign(new TRPCError({ code: 'TOO_MANY_REQUESTS', message: `${message} Wait ${wait}, then try again.` }), { wait: seconds })
}

/** At most `max` in this time, or a 429: limit(`mail|${ctx.user.id}`, 5, 60). Put whose limit it is in the key. */
export function limit(key: string, max: number, seconds: number, message?: string): void {
  const wait = waitFor(key, max)
  if (wait > 0) tooMany(wait, message)
  hit(key, seconds)
}

/** For tests: every test starts with nothing counted. */
export const forgetAll = (): void => counters.clear()
