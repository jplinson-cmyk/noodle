import { createHash, randomBytes } from 'node:crypto'
import { compare, hash } from 'bcryptjs'
import { type PasswordRules, passwordProblem } from '../../../shared/accounts.ts'
import { config } from '../../config.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { forget, hit, waitFor } from '../../core/limits.ts'
import { log } from '../../core/log.ts'
import { endSessions } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { tellSignInChanged } from './mails.ts'

const rounds = 12
/** For an address without an account, so that it takes as long as a wrong password. */
const nobody = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7xjZ4rE7W6PjCk8l4r8fYt0gF7u1K3e'

export const hashPassword = (password: string): Promise<string> => hash(password, rounds)
/** Also right for the hashes of Noodle 1, which start with $2y$. */
export const isPassword = (password: string, hashed: string | undefined): Promise<boolean> => compare(password, hashed ?? nobody)
/** For an account that nobody can log in to yet. */
export const noPassword = (): Promise<string> => hashPassword(randomBytes(48).toString('base64url'))

/** While a site is being tried out nothing is asked, until an administrator saves a rule. */
export async function passwordRules(ctx: Context): Promise<PasswordRules> {
  const saved = await Promise.all((['password_min_length', 'password_require_mixed', 'password_check_breached'] as const).map((key) => settings.stored(ctx, key)))
  if (!config.production && !saved.includes(true)) return { min: 0, mixed: false, breached: false }
  return {
    min: Math.max(8, await settings.get(ctx, 'password_min_length')),
    mixed: await settings.get(ctx, 'password_require_mixed'),
    breached: await settings.get(ctx, 'password_check_breached'),
  }
}

/** Stops with a message under the field when the site does not take this as a new password. */
export async function checkNewPassword(ctx: Context, password: string, field = 'password'): Promise<void> {
  const rules = await passwordRules(ctx)
  const problem = passwordProblem(password, rules)
  if (problem) fieldErrors({ [field]: problem })
  if (rules.breached && (await wasBreached(password))) {
    fieldErrors({ [field]: 'This password was found in a data breach on another site. Choose a different one.' })
  }
}

/** Only the first five signs of the hash leave this site. When the list cannot be reached, the password counts as good. */
async function wasBreached(password: string): Promise<boolean> {
  const sum = createHash('sha1').update(password).digest('hex').toUpperCase()
  try {
    const answer = await fetch(`https://api.pwnedpasswords.com/range/${sum.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!answer.ok) return false
    return (await answer.text()).split('\n').some((line) => line.startsWith(`${sum.slice(5)}:`) && Number(line.split(':')[1]) > 0)
  } catch (error) {
    log.warn('The list of breached passwords did not answer.', { error })
    return false
  }
}

/**
 * The person who is logged in shows that it is them. Wrong tries count together for every form that asks this, so
 * whoever finds a browser logged in cannot use it to guess the password.
 */
export async function checkCurrentPassword(ctx: Context, password: string, field = 'current_password'): Promise<void> {
  const id = ctx.user?.id ?? 0
  const key = `current-password|${id}`
  const wait = waitFor(key, await settings.get(ctx, 'lockout_attempts'))
  if (wait > 0) fieldErrors({ [field]: `Too many tries. Wait ${Math.ceil(wait / 60)} minutes, then try again.` })
  if (password === '') fieldErrors({ [field]: 'Fill in your password.' })
  // Counted before it is checked, so that many at once do not slip through.
  hit(key, (await settings.get(ctx, 'lockout_minutes')) * 60)
  const row = await ctx.db.selectFrom('users').select('password').where('id', '=', id).executeTakeFirst()
  if (await isPassword(password, row?.password)) return forget(key)
  fieldErrors({ [field]: 'The password is incorrect.' })
}

/**
 * The one place where a password is saved. Every other session of the person ends, and a link that was asked for before
 * does not undo it. `own`: they chose it themselves, so an administrator's request for a new one is done and they get
 * an email about it.
 */
export async function setPassword(ctx: Context, userId: number, password: string, { own }: { own: boolean }): Promise<void> {
  const hashed = await hashPassword(password)
  await inTransaction(ctx, async (ctx) => {
    const { email } = await ctx.db
      .updateTable('users')
      .set({ password: hashed, updated_at: new Date(), ...(own && { must_change_password: false }) })
      .where('id', '=', userId)
      .returning('email')
      .executeTakeFirstOrThrow()
    await ctx.db.deleteFrom('password_reset_tokens').where('email', '=', email).execute()
    await endSessions(ctx, userId, { but: ctx.session?.user_id === userId ? ctx.session.id : undefined })
    if (!own) return
    if (ctx.user?.id === userId) await audit(ctx, 'user.password_changed', { subject: ['user', userId] })
    await tellSignInChanged(ctx, userId, 'Your password was changed')
  })
}
