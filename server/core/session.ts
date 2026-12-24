import { createHash, randomBytes } from 'node:crypto'
import type {} from '@fastify/cookie'
import type { FastifyRequest } from 'fastify'
import { type Selectable, sql } from 'kysely'
import { config } from '../config.ts'
import type { DB } from '../db/types.ts'
import type { Context } from './context.ts'
import { settings } from './settings.ts'

/** What the server knows about the person who asks. Never the password or anything else that is secret. */
export const userColumns = [
  'id',
  'name',
  'email',
  'email_verified_at',
  'site_role',
  'timezone',
  'email_notifications',
  'suspended_at',
  'erased_at',
  'must_change_password',
  'two_factor_confirmed_at',
  'country',
  'city',
  'description',
  'interests',
  'web_page',
  'phone',
  'email_visibility',
  'avatar_file_id',
  'avatar_description',
  'first_login_at',
  'last_login_at',
  'last_access_at',
  'created_at',
] as const

export type User = Pick<Selectable<DB['users']>, (typeof userColumns)[number]>

export type SwitchedRole = 'student' | 'assistant' | 'guest'

/** What a session remembers besides who it is. Kept as JSON in sessions.payload, so the database can add to it. */
export type SessionData = {
  /** "Remember me": does not end when nothing happens for a while. */
  remember?: boolean
  /** Milliseconds. When the person last typed their password. */
  confirmed_at?: number
  /** Course id to the role a teacher is trying out. */
  role_switch?: Record<string, SwitchedRole>
  /** Course id to the stamp of the guest password that was right. */
  guest_access?: Record<string, string>
  /** A log in that waits for its two-step code. `mark` changes when the way to log in is changed. */
  login?: { id: number; mark: string; remember: boolean } | null
  /** What a passkey has to sign. */
  challenge?: string | null
  /** This browser started setting up two-step sign-in, so it may show the key. */
  two_step_key?: string | null
}

/** The id is the SHA-256 of the token in the cookie. user_id is null while a log in waits for its code. */
export type Session = { id: string; user_id: number | null; data: SessionData }

const cookie = 'noodle_session'
/** Scripts may read this one: it lets the log in page say why somebody is there. '1' or 'suspended'. */
const hint = 'noodle_signed_in'
const day = 24 * 60 * 60
/** The longest that a browser keeps a cookie. */
const rememberSeconds = 400 * day
const seconds = () => Math.floor(Date.now() / 1000)
const idOf = (token: string): string => createHash('sha256').update(token).digest('hex')

/**
 * Who is behind this request: the context with the person and their session filled in. The server calls it once for
 * every request.
 */
export async function identify(ctx: Context): Promise<Context> {
  const request = ctx.web?.request
  const token = request?.cookies[cookie]
  if (!token) return ctx
  const id = idOf(token)
  const row = await ctx.db
    .selectFrom('sessions')
    .leftJoin('users', 'users.id', 'sessions.user_id')
    .select(['sessions.user_id', 'sessions.payload', 'sessions.last_activity'])
    .select(userColumns.map((column) => `users.${column}` as const))
    .where('sessions.id', '=', id)
    .executeTakeFirst()
  if (!row) return ctx

  const { user_id, payload, last_activity, ...person } = row
  const session: Session = { id, user_id, data: JSON.parse(payload) }
  const user = user_id === null ? null : (person as User)
  const idle = seconds() - last_activity
  if (idle > (await settings.get(ctx, 'session_timeout_minutes')) * 60) {
    if (!session.data.remember || idle > rememberSeconds) {
      await endSession({ ...ctx, session }, 'idle')
      return ctx
    }
    // Remembered, but whoever is there now has to type the password again where it is asked for.
    session.data = { remember: true }
    await ctx.db
      .updateTable('sessions')
      .set({ payload: JSON.stringify(session.data) })
      .where('id', '=', id)
      .execute()
  }
  if (user && (user.suspended_at !== null || user.erased_at !== null)) {
    await endSession({ ...ctx, session }, 'suspended')
    return ctx
  }

  // An open page asks for news by itself; web/app/api.ts says when somebody is there. Once a minute is enough to know.
  if (idle >= 60 && (!request.url?.startsWith('/api') || request.headers['x-noodle-active'] !== undefined)) {
    await ctx.db
      .updateTable('sessions')
      .set({ last_activity: seconds(), ip_address: ctx.ip || null })
      .where('id', '=', id)
      .execute()
    if (user) await ctx.db.updateTable('users').set({ last_access_at: new Date() }).where('id', '=', user.id).execute()
  }
  return { ...ctx, user, session }
}

/** A new session with a new token, in place of the one there was. ctx.session is the new one; ctx.user stays as it is. */
export async function startSession(ctx: Context, userId: number | null, data: SessionData = {}): Promise<Session> {
  if (ctx.session) await ctx.db.deleteFrom('sessions').where('id', '=', ctx.session.id).execute()
  const token = randomBytes(32).toString('base64url')
  const session: Session = { id: idOf(token), user_id: userId, data }
  await ctx.db
    .insertInto('sessions')
    .values({
      id: session.id,
      user_id: userId,
      ip_address: ctx.ip || null,
      user_agent: ctx.web?.request.headers['user-agent']?.slice(0, 500) ?? null,
      payload: JSON.stringify(data),
      last_activity: seconds(),
    })
    .execute()
  ctx.session = session

  const { web } = ctx
  if (web) {
    const options = { path: '/', sameSite: 'lax', secure: isSecure(web.request), ...(data.remember && { maxAge: rememberSeconds }) } as const
    web.reply.setCookie(cookie, token, { ...options, httpOnly: true })
    if (userId !== null) web.reply.setCookie(hint, '1', { ...options, maxAge: rememberSeconds })
  }
  return session
}

const isSecure = (request: FastifyRequest): boolean => request.protocol === 'https' || (config.url.protocol === 'https:' && request.hostname === config.url.hostname)

/** Logs this browser out. */
export async function endSession(ctx: Context, why?: 'suspended' | 'idle'): Promise<void> {
  if (ctx.session) await ctx.db.deleteFrom('sessions').where('id', '=', ctx.session.id).execute()
  ctx.user = null
  ctx.session = null
  ctx.web?.reply.clearCookie(cookie, { path: '/' })
  // After a long pause the sign stays: the log in page then says that the session has ended.
  if (why === 'idle') return
  if (why) ctx.web?.reply.setCookie(hint, why, { path: '/', sameSite: 'lax', maxAge: 60 })
  else ctx.web?.reply.clearCookie(hint, { path: '/' })
}

/** Logs a person out everywhere, or everywhere but in this browser. */
export async function endSessions(ctx: Context, userId: number, { but }: { but?: string | undefined } = {}): Promise<void> {
  let query = ctx.db.deleteFrom('sessions').where('user_id', '=', userId)
  if (but !== undefined) query = query.where('id', '!=', but)
  await query.execute()
}

/** Remembers something in this session, and leaves the rest of it as it is. */
export async function keep(ctx: Context, changes: Partial<SessionData>): Promise<void> {
  if (!ctx.session) return
  await ctx.db
    .updateTable('sessions')
    .set({ payload: sql`(payload::jsonb || ${JSON.stringify(changes)}::jsonb)::text` })
    .where('id', '=', ctx.session.id)
    .execute()
  ctx.session.data = { ...ctx.session.data, ...changes }
}

/** How long a password that was typed again counts. */
const confirmedFor = 3 * 60 * 60 * 1000
export const hasConfirmedPassword = (ctx: Context): boolean => Date.now() - (ctx.session?.data.confirmed_at ?? 0) < confirmedFor

/** Every day: sessions that nobody can use any more. */
export async function forgetOldSessions(ctx: Context): Promise<void> {
  const idle = seconds() - (await settings.get(ctx, 'session_timeout_minutes')) * 60
  await ctx.db
    .deleteFrom('sessions')
    .where('last_activity', '<', idle)
    .where((e) => e.or([e(sql<string | null>`payload::jsonb ->> 'remember'`, 'is distinct from', 'true'), e('last_activity', '<', seconds() - rememberSeconds)]))
    .execute()
}
