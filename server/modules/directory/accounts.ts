import { type Selectable, type SqlBool, sql } from 'kysely'
import type { SiteRole } from '../../../shared/directory.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { endSessions } from '../../core/session.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { addressTaken, checkNewAddress } from '../accounts/addresses.ts'
import { keepAnAdministrator } from '../accounts/erase.ts'
import { sendInvitation, sendVerifyLink, tellEmailChanged } from '../accounts/mails.ts'
import { hashPassword, noPassword } from '../accounts/passwords.ts'

/** What site staff change on other people's accounts. Callers ask for the right first. */

const columns = [
  'id',
  'name',
  'email',
  'site_role',
  'email_verified_at',
  'first_login_at',
  'suspended_at',
  'erased_at',
  'must_change_password',
  'two_factor_confirmed_at',
  'created_at',
] as const
export type Person = Pick<Selectable<DB['users']>, (typeof columns)[number]>

/** Erased accounts are not among them. */
export const personsOf = (ctx: Context, ids: number[]): Promise<Person[]> =>
  ctx.db.selectFrom('users').select(columns).where('id', '=', oneOf(ids)).where('erased_at', 'is', null).orderBy('id').execute()
/** By address, also the erased ones. */
export const accountsWith = (ctx: Context, emails: string[]): Promise<Person[]> =>
  ctx.db.selectFrom('users').select(columns).where('email', '=', sql<string>`any(${emails}::text[])`).execute()
export const personOf = async (ctx: Context, id: number): Promise<Person> => found((await personsOf(ctx, [id]))[0])

/** They logged in with this address, but never showed that it is theirs. */
export const claimsAddress = (person: Pick<Person, 'email_verified_at' | 'first_login_at'>): boolean => person.email_verified_at === null && person.first_login_at !== null
/** For .where() on 'users': without those people. */
export const sureOfAddress = () => sql<SqlBool>`(users.email_verified_at is not null or users.first_login_at is null)`

/**
 * An account without an invitation. With a password the person can log in at once, so whoever makes the account answers
 * for the address. Without one nobody can log in until an invitation is sent.
 */
export async function createAccount(
  ctx: Context,
  { password, mustChange = false, ...person }: { name: string; email: string; site_role: SiteRole; password?: string; mustChange?: boolean },
): Promise<number> {
  const hashed = await (password === undefined ? noPassword() : hashPassword(password))
  const now = new Date()
  return inTransaction(ctx, async (ctx) => {
    const user = await ctx.db
      .insertInto('users')
      .values({ ...person, password: hashed, email_verified_at: password === undefined ? null : now, must_change_password: mustChange, created_at: now, updated_at: now })
      .onConflict((taken) => taken.column('email').doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!user) return addressTaken()
    await audit(ctx, 'user.created', { subject: ['user', user.id], data: { role: person.site_role } })
    return user.id
  })
}

/** A new address has to be confirmed again. Only a new one has to follow the rule for addresses. */
export async function changeDetails(ctx: Context, person: Person, { name, email }: { name: string; email: string }): Promise<void> {
  const moved = email !== person.email
  if (!moved && name === person.name) return
  if (moved) await checkNewAddress(ctx, email, person.id)
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .updateTable('users')
      .set({ name, email, updated_at: new Date(), ...(moved && { email_verified_at: null }) })
      .where('id', '=', person.id)
      .execute()
      .catch((error: { code?: string }) => (error.code === '23505' ? addressTaken() : Promise.reject(error)))
    await audit(ctx, 'user.updated', { subject: ['user', person.id] })
    if (!moved) return
    // A reset link sent to the old address must stop working.
    await ctx.db.deleteFrom('password_reset_tokens').where('email', '=', person.email).execute()
    // Somebody who never joined still needs a link that lets them choose a password.
    if (person.email_verified_at === null) return sendInvitation(ctx, person.id)
    await sendVerifyLink(ctx, person.id)
    await tellEmailChanged(ctx, person.email)
  })
}

export async function changeRole(ctx: Context, person: Person, role: SiteRole): Promise<void> {
  if (role === person.site_role) return
  if (role !== 'member' && claimsAddress(person)) {
    fieldErrors({ account: 'This person has not confirmed their email address yet, so the account may belong to somebody else. Give the role after that.' })
  }
  await inTransaction(ctx, async (ctx) => {
    if (person.site_role === 'admin') await keepAnAdministrator(ctx, person.id)
    await ctx.db.updateTable('users').set({ site_role: role, updated_at: new Date() }).where('id', '=', person.id).execute()
    await audit(ctx, 'user.role_changed', { subject: ['user', person.id], data: { old: person.site_role, new: role } })
  })
}

export async function suspend(ctx: Context, person: Person): Promise<void> {
  if (person.suspended_at !== null) return
  await inTransaction(ctx, async (ctx) => {
    if (person.site_role === 'admin') await keepAnAdministrator(ctx, person.id)
    await ctx.db.updateTable('users').set({ suspended_at: new Date(), updated_at: new Date() }).where('id', '=', person.id).execute()
    await endSessions(ctx, person.id)
    await audit(ctx, 'user.suspended', { subject: ['user', person.id] })
  })
}

export async function reinstate(ctx: Context, person: Person): Promise<void> {
  if (person.suspended_at === null) return
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.updateTable('users').set({ suspended_at: null, updated_at: new Date() }).where('id', '=', person.id).execute()
    await audit(ctx, 'user.reinstated', { subject: ['user', person.id] })
  })
}

/** They choose a new password when they next open the site. This logs nobody out. */
export async function askNewPassword(ctx: Context, ids: number[]): Promise<void> {
  await ctx.db.updateTable('users').set({ must_change_password: true, updated_at: new Date() }).where('id', '=', oneOf(ids)).execute()
}
