import type { FastifyReply, FastifyRequest } from 'fastify'
import { sql } from 'kysely'
import type { Db } from '../db/client.ts'
import type { Session, User } from './session.ts'

/** Who asks, and the way to the database. Everything in the core gets it as its first argument. */
export type Context = {
  db: Db
  user: User | null
  session: Session | null
  ip: string
  /** What was read once for this request; see once(). */
  memo: Map<string, unknown>
  /** For cookies and headers. Null in planned work. */
  web: { request: FastifyRequest; reply: FastifyReply } | null
}

export type PersonContext = Context & { user: User; session: Session }

/** For planned work and commands: nobody is logged in. */
export const systemContext = (db: Db): Context => ({ db, user: null, session: null, ip: '', memo: new Map(), web: null })

/** Many questions about one thing cost one query in a request. After a change: ctx.memo.delete(key). */
export function once<Value>(ctx: Context, key: string, read: () => Promise<Value>): Promise<Value> {
  const known = ctx.memo.get(key) as Promise<Value> | undefined
  if (known) return known
  const value = read()
  ctx.memo.set(key, value)
  // A failed question is asked again.
  value.catch(() => ctx.memo.delete(key))
  return value
}

type Waiting = { saved: (() => unknown)[]; undone: (() => unknown)[] }

/** What waits for the end of a transaction, by the handle of that transaction. */
const waiting = new WeakMap<Db, Waiting>()
let savepoints = 0

/** All or nothing. Inside another one it can fail on its own: what the outer one did before it stays. */
export async function inTransaction<Ctx extends Context, Value>(ctx: Ctx, work: (ctx: Ctx) => Promise<Value>): Promise<Value> {
  const outer = waiting.get(ctx.db)

  if (outer) {
    const point = sql.id(`point_${++savepoints}`)
    const { length: saved } = outer.saved
    const { length: undone } = outer.undone
    await sql`savepoint ${point}`.execute(ctx.db)
    try {
      const value = await work(ctx)
      await sql`release savepoint ${point}`.execute(ctx.db)
      return value
    } catch (error) {
      await sql`rollback to savepoint ${point}`.execute(ctx.db)
      outer.saved.length = saved
      for (const next of outer.undone.splice(undone)) await next()
      ctx.memo.clear()
      throw error
    }
  }

  const list: Waiting = { saved: [], undone: [] }
  let value: Value
  try {
    value = await ctx.db.transaction().execute((db) => {
      waiting.set(db, list)
      return work({ ...ctx, db })
    })
  } catch (error) {
    ctx.memo.clear()
    for (const next of list.undone) await next()
    throw error
  }
  for (const next of list.saved) await next()
  return value
}

/** Runs when the transaction around it is saved, and never when it is taken back. For what the database cannot undo, such as deleting a file. */
export async function afterCommit(ctx: Context, next: () => unknown): Promise<void> {
  const list = waiting.get(ctx.db)
  if (list) list.saved.push(next)
  else await next()
}

/** Runs when the transaction around it is taken back: to delete a file that was written for it. */
export function afterRollback(ctx: Context, next: () => unknown): void {
  waiting.get(ctx.db)?.undone.push(next)
}
