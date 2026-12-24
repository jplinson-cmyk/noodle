import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, refuse } from '../../core/errors.ts'
import { hit, waitFor } from '../../core/limits.ts'
import { decrypt, encrypt } from '../../core/secret.ts'
import { endSessions, hasConfirmedPassword, keep } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { codeSeconds, isRightCode, newRecoveryCode, newRecoveryCodes, newSecret, qrCode } from '../../core/twofactor.ts'
import { tellSignInChanged } from './mails.ts'
import { requiresTwoStep } from './ready.ts'

const none = { two_factor_secret: null, two_factor_recovery_codes: null, two_factor_confirmed_at: null }

/** Whether this code of the app is right. It works once. */
export function useCode(user: { id: number; two_factor_secret: string | null }, code: string): boolean {
  const used = `two-step-code|${user.id}|${code}`
  if (user.two_factor_secret === null || waitFor(used, 1) > 0 || !isRightCode(decrypt(user.two_factor_secret), code)) return false
  hit(used, codeSeconds)
  return true
}

/** Each recovery code works once: a new one takes its place. */
export const useRecoveryCode = (ctx: Context, userId: number, code: string): Promise<boolean> =>
  inTransaction(ctx, async (ctx) => {
    const { two_factor_recovery_codes: stored } = await ctx.db
      .selectFrom('users')
      .select('two_factor_recovery_codes')
      .where('id', '=', userId)
      .forUpdate()
      .executeTakeFirstOrThrow()
    const codes: string[] = stored === null ? [] : JSON.parse(decrypt(stored))
    if (code === '' || !codes.includes(code)) return false
    const next = codes.map((one) => (one === code ? newRecoveryCode() : one))
    await ctx.db
      .updateTable('users')
      .set({ two_factor_recovery_codes: encrypt(JSON.stringify(next)) })
      .where('id', '=', userId)
      .execute()
    return true
  })

const mine = (ctx: PersonContext) => ctx.db.selectFrom('users').select(['two_factor_secret', 'two_factor_recovery_codes']).where('id', '=', ctx.user.id).executeTakeFirstOrThrow()
const change = (ctx: PersonContext, values: Partial<Record<keyof typeof none, string | Date | null>>) =>
  ctx.db
    .updateTable('users')
    .set(values as never)
    .where('id', '=', ctx.user.id)
    .execute()

const isOn = (ctx: PersonContext): boolean => ctx.user.two_factor_confirmed_at !== null
const codesOf = async (ctx: PersonContext): Promise<string[]> => JSON.parse(decrypt((await mine(ctx)).two_factor_recovery_codes ?? encrypt('[]')))

/** The page "Two-step sign-in". Before the password was typed again it gets nothing but that. */
export async function twoStepPage(ctx: PersonContext) {
  const page = { confirmed: hasConfirmedPassword(ctx), on: isOn(ctx), required: await requiresTwoStep(ctx, ctx.user), setup: null as { secret: string; qr: string } | null }
  const { two_factor_secret: stored } = await mine(ctx)
  // Only in the browser where it was started: a key that somebody else has seen protects nothing.
  if (page.confirmed && !page.on && stored !== null && ctx.session.data.two_step_key === stored) {
    const secret = decrypt(stored)
    page.setup = { secret, qr: qrCode(secret, await settings.get(ctx, 'site_name'), ctx.user.email) }
  }
  return page
}

/** A new key each time, so a code scanned in an unfinished try never works. */
export async function startTwoStep(ctx: PersonContext): Promise<void> {
  if (isOn(ctx)) refuse()
  const secret = encrypt(newSecret())
  await change(ctx, { ...none, two_factor_secret: secret })
  await keep(ctx, { two_step_key: secret })
}

export async function cancelTwoStep(ctx: PersonContext): Promise<void> {
  if (!isOn(ctx)) await change(ctx, none)
}

/** Turns it on once the app gives the right code. Gives the recovery codes. */
export async function confirmTwoStep(ctx: PersonContext, typed: string): Promise<string[]> {
  if (isOn(ctx)) refuse()
  const { two_factor_secret } = await mine(ctx)
  if (!useCode({ id: ctx.user.id, two_factor_secret }, typed.replace(/\s+/g, ''))) {
    fieldErrors({ code: 'This code is not right. Wait for the next one and type that. If it keeps failing, set the clock of your phone to automatic.' })
  }
  const codes = newRecoveryCodes()
  await inTransaction(ctx, async (ctx) => {
    await change(ctx, { two_factor_confirmed_at: new Date(), two_factor_recovery_codes: encrypt(JSON.stringify(codes)) })
    // Whoever got in elsewhere with the password alone has to log in again, with a code.
    await endSessions(ctx, ctx.user.id, { but: ctx.session.id })
    await audit(ctx, 'user.two_step_on', { subject: ['user', ctx.user.id] })
    await tellSignInChanged(ctx, ctx.user.id, 'Two-step sign-in was turned on')
  })
  return codes
}

export async function showRecoveryCodes(ctx: PersonContext): Promise<string[]> {
  if (!isOn(ctx)) refuse()
  await audit(ctx, 'user.two_step_codes_shown', { subject: ['user', ctx.user.id] })
  return codesOf(ctx)
}

export async function makeRecoveryCodes(ctx: PersonContext): Promise<string[]> {
  if (!isOn(ctx)) refuse()
  const codes = newRecoveryCodes()
  await inTransaction(ctx, async (ctx) => {
    await change(ctx, { two_factor_recovery_codes: encrypt(JSON.stringify(codes)) })
    await audit(ctx, 'user.two_step_codes_made', { subject: ['user', ctx.user.id] })
    await tellSignInChanged(ctx, ctx.user.id, 'New recovery codes for two-step sign-in were made')
  })
  return codes
}

/** Also the way to another phone. Who must use it is sent to set it up again before anything else. */
export const turnOffTwoStep = (ctx: PersonContext): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    await change(ctx, none)
    await audit(ctx, 'user.two_step_off', { subject: ['user', ctx.user.id] })
    await tellSignInChanged(ctx, ctx.user.id, 'Two-step sign-in was turned off')
  })

/** For an administrator, when somebody lost their phone and their codes. Ask user.resetSignIn first. */
export const resetTwoStep = (ctx: Context, userId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    await ctx.db.updateTable('users').set(none).where('id', '=', userId).execute()
    await audit(ctx, 'user.two_factor_reset', { subject: ['user', userId] })
    await tellSignInChanged(ctx, userId, 'Two-step sign-in was turned off')
  })
