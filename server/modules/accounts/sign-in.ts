import { createHmac } from 'node:crypto'
import { TRPCError } from '@trpc/server'
import type { z } from 'zod'
import type { codeForm, logInForm } from '../../../shared/accounts.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { forget, hit, tooMany, waitFor } from '../../core/limits.ts'
import { emit } from '../../core/module.ts'
import { appKey } from '../../core/secret.ts'
import { endSession, startSession, userColumns } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { isPassword } from './passwords.ts'
import { useCode, useRecoveryCode } from './two-step.ts'

const suspended = 'This account is suspended.'
/** Wrong tries of people who never logged in from that address, in an hour: for one account, and from one address for all accounts. */
const wrongForAccount = 100
/** shortcut: one number for every site, room for a school where many people mistype. Make it a setting when that is too few. */
const wrongFromAddress = 300

const keysOf = (ctx: Context, email: string) => ({ here: `log-in|${email}|${ctx.ip}`, account: `log-in-account|${email}`, address: `log-in-address|${ctx.ip}` })

/** After a new password: the wrong tries were for the one before. */
export function forgetWrongTries(ctx: Context, email: string): void {
  const { here, account } = keysOf(ctx, email)
  forget(here)
  forget(account)
}

/** What a log in that waits for its code was started with. */
const markOf = (user: { password: string; two_factor_secret: string | null }): string =>
  createHmac('sha256', appKey())
    .update(JSON.stringify([user.password, user.two_factor_secret]))
    .digest('hex')

const findUser = (ctx: Context) => ctx.db.selectFrom('users').select([...userColumns, 'password', 'two_factor_secret', 'two_factor_recovery_codes'])

/** 'code': the password was right, and now the two-step code is asked for. */
export async function logIn(ctx: Context, { email, password, remember }: z.infer<typeof logInForm>): Promise<{ next: 'in' | 'code' }> {
  const [most, minutes, user, earlier] = await Promise.all([
    settings.get(ctx, 'lockout_attempts'),
    settings.get(ctx, 'lockout_minutes'),
    findUser(ctx).where('email', '=', email).executeTakeFirst(),
    // Who logged in from here before is no stranger, so nobody can lock others out by trying wrong passwords.
    ctx.db
      .selectFrom('audit_events')
      .innerJoin('users', 'users.id', 'audit_events.user_id')
      .select('audit_events.id')
      .where('audit_events.name', '=', 'user.login')
      .where('audit_events.ip_address', '=', ctx.ip)
      .where('users.email', '=', email)
      .limit(1)
      .executeTakeFirst(),
  ])
  const keys = keysOf(ctx, email)
  const wait = Math.max(waitFor(keys.here, most), earlier ? 0 : Math.max(waitFor(keys.account, wrongForAccount), waitFor(keys.address, wrongFromAddress)))
  if (wait > 0) tooMany(wait)
  // Counted before the password is checked, so that many at once do not slip through.
  hit(keys.here, minutes * 60)

  if (!(await isPassword(password, user?.password)) || !user) {
    if (!earlier) for (const key of [keys.account, keys.address]) hit(key, 3600)
    // What was typed stays out of the log: it may be somebody's password.
    await audit(ctx, 'user.login_failed', { subject: user ? ['user', user.id] : null, userId: null })
    return fieldErrors({ email: 'These credentials do not match our records.' })
  }
  if (user.suspended_at !== null || user.erased_at !== null) fieldErrors({ email: suspended })
  if (user.two_factor_confirmed_at !== null) {
    await startSession(ctx, null, { login: { id: user.id, mark: markOf(user), remember } })
    return { next: 'code' }
  }
  await enter(ctx, user, remember)
  return { next: 'in' }
}

const again = (message: string): never => {
  throw new TRPCError({ code: 'UNAUTHORIZED', message })
}

/** The second step: a code of the app or a recovery code. */
export async function logInWithCode(ctx: Context, given: z.infer<typeof codeForm>): Promise<void> {
  const login = ctx.session?.data.login
  if (!login) return again('Log in again.')
  const user = await findUser(ctx).where('id', '=', login.id).executeTakeFirst()
  if (!user || login.mark !== markOf(user) || user.two_factor_confirmed_at === null) {
    await endSession(ctx)
    return again('The way to log in to this account was changed. Log in again.')
  }

  const key = `two-step|${user.id}`
  const wait = waitFor(key, await settings.get(ctx, 'lockout_attempts'))
  if (wait > 0) tooMany(wait)
  hit(key, (await settings.get(ctx, 'lockout_minutes')) * 60)

  const code = given.code.replace(/\s+/g, '')
  const right = code !== '' ? useCode(user, code) : await useRecoveryCode(ctx, user.id, given.recovery_code.trim())
  if (!right) {
    await audit(ctx, 'user.two_step_failed', { subject: ['user', user.id], userId: null })
    if (code === '') fieldErrors({ recovery_code: 'This recovery code is not right, or it was used before. Try another one.' })
    fieldErrors({ code: 'This code is not right. Wait for the next one and type that. If it keeps failing, set the clock of your phone to automatic.' })
  }
  if (user.suspended_at !== null || user.erased_at !== null) fieldErrors({ code: suspended })
  await enter(ctx, user, login.remember)
}

type Entering = { id: number; email: string; first_login_at: Date | null }

/** Logs somebody in who has shown who they are. */
export async function enter(ctx: Context, user: Entering, remember: boolean): Promise<void> {
  const now = new Date()
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .updateTable('users')
      .set({ first_login_at: user.first_login_at ?? now, last_login_at: now, last_access_at: now })
      .where('id', '=', user.id)
      .execute()
    await audit(ctx, 'user.login', { subject: ['user', user.id], userId: user.id })
    await emit(ctx, 'person.loggedIn', { userId: user.id })
  })
  await startSession(ctx, user.id, { remember })
  forget(keysOf(ctx, user.email).here)
  forget(`two-step|${user.id}`)
}
