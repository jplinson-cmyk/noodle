import { TRPCError } from '@trpc/server'
import pg from 'pg'
import { vi } from 'vitest'
import { FieldErrors } from '../../server/core/errors.ts'

/** What stands at the fields of a form after this was refused. */
export async function wrong(call: Promise<unknown>): Promise<Record<string, string>> {
  const error = await call.then(
    () => new Error('This was accepted.'),
    (error: unknown) => error,
  )
  if (error instanceof TRPCError && error.cause instanceof FieldErrors) return error.cause.fields
  throw error
}

/** How many questions the database gets while this is done. */
export async function queries(work: () => Promise<unknown>): Promise<number> {
  const spy = vi.spyOn(pg.Client.prototype, 'query')
  await work()
  const count = spy.mock.calls.length
  spy.mockRestore()
  return count
}

/** What only an administrator may do. A manager runs courses, not the site. */
export const adminOnly = {
  guest: 'login',
  stranger: 403,
  student: 403,
  otherStudent: 403,
  assistant: 403,
  teacher: 403,
  manager: 403,
  administrator: 'ok',
} as const
