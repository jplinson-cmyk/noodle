import { config } from '../config.ts'

type Known = Error & { code?: unknown; table?: unknown; constraint?: unknown }

/** An error without what people typed. PostgreSQL repeats whole rows in `detail` and `where`; they reach no log, no job and no answer. */
export function safeError(error: unknown): Error {
  const { message, stack, code, table, constraint, cause } = (error instanceof Error ? error : new Error(String(error))) as Known
  const safe = Object.assign(new Error(message.split('\n')[0]), { code, table, constraint })
  safe.stack = stack
  if (cause instanceof Error) safe.cause = safeError(cause)
  return safe
}

/** The path of a request without its query and without the keys that links in emails carry. */
export const safePath = (url: string): string => (url.split('?')[0] ?? '').replace(/[\w-]{32,}/g, '...')

const levels = ['debug', 'info', 'warn', 'error', 'silent']
const lowest = levels.indexOf(config.logLevel)

function write(level: 'debug' | 'info' | 'warn' | 'error', message: string, { error, ...more }: Record<string, unknown> = {}): void {
  if (levels.indexOf(level) < lowest) return
  const about: Record<string, unknown> = { time: new Date().toISOString(), level, message, ...more }
  if (error !== undefined) {
    const { message, stack, code, table, constraint, cause } = safeError(error) as Known
    about.error = { message, code, table, constraint, stack, cause: (cause as Error | undefined)?.message }
  }
  console[level === 'debug' ? 'log' : level](JSON.stringify(about))
}

/** One line of JSON for each thing worth knowing: log.error('The job failed.', { error, job: name }). Never give it a whole form, a key or a person. */
export const log = {
  debug: (message: string, more?: Record<string, unknown>) => write('debug', message, more),
  info: (message: string, more?: Record<string, unknown>) => write('info', message, more),
  warn: (message: string, more?: Record<string, unknown>) => write('warn', message, more),
  error: (message: string, more?: Record<string, unknown>) => write('error', message, more),
}
