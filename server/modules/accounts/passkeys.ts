import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { config } from '../../config.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { limit } from '../../core/limits.ts'
import { keep, startSession, userColumns } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { tellSignInChanged } from './mails.ts'
import { enter } from './sign-in.ts'

/** A passkey belongs to this address of the site. Under another one it does not work. */
const { origin, hostname: site } = new URL(config.url)
const most = 20
/** tRPC cannot say what is in the extensions, and nothing here asks for one. */
type ForBrowser<Make extends (...given: never[]) => Promise<object>> = Omit<Awaited<ReturnType<Make>>, 'extensions'>
const transportsOf = (stored: string | null) => (stored ? stored.split(',') : []) as never[]

export const myPasskeys = (ctx: PersonContext) =>
  ctx.db.selectFrom('passkeys').select(['id', 'name', 'created_at', 'last_used_at']).where('user_id', '=', ctx.user.id).orderBy('id').execute()

/** For startRegistration() of the browser. */
export async function newPasskeyOptions(ctx: PersonContext): Promise<ForBrowser<typeof generateRegistrationOptions>> {
  const known = await ctx.db.selectFrom('passkeys').select(['credential_id', 'transports']).where('user_id', '=', ctx.user.id).execute()
  if (known.length >= most) fieldErrors({ name: `You can have at most ${most} passkeys. Remove one first.` })
  const options = await generateRegistrationOptions({
    rpName: await settings.get(ctx, 'site_name'),
    rpID: site,
    userName: ctx.user.email,
    userDisplayName: ctx.user.name,
    userID: new TextEncoder().encode(String(ctx.user.id)),
    excludeCredentials: known.map((key) => ({ id: key.credential_id, transports: transportsOf(key.transports) })),
    // The key asks for a finger, face or PIN, so it counts as two steps.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  await keep(ctx, { challenge: options.challenge })
  return options
}

export async function addPasskey(ctx: PersonContext, name: string, response: RegistrationResponseJSON): Promise<void> {
  const fail = (): never => fieldErrors({ name: 'This passkey could not be added. Try again.' })
  const challenge = await takeChallenge(ctx)
  if (!challenge) return fail()
  const answer = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: site,
    requireUserVerification: true,
  }).catch(() => null)
  if (!answer?.verified) return fail()
  const { id, publicKey, counter, transports } = answer.registrationInfo.credential
  await inTransaction(ctx, async (ctx) => {
    const added = await ctx.db
      .insertInto('passkeys')
      .values({ user_id: ctx.user.id, credential_id: id, public_key: Buffer.from(publicKey).toString('base64url'), counter, transports: transports?.join(',') || null, name })
      .onConflict((same) => same.column('credential_id').doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!added) fieldErrors({ name: 'This passkey was added before.' })
    await audit(ctx, 'user.passkey_added', { subject: ['user', ctx.user.id], data: { name } })
    await tellSignInChanged(ctx, ctx.user.id, 'A passkey was added')
  })
}

export const removePasskey = (ctx: PersonContext, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { name } = found(await ctx.db.deleteFrom('passkeys').where('id', '=', id).where('user_id', '=', ctx.user.id).returning('name').executeTakeFirst())
    await audit(ctx, 'user.passkey_removed', { subject: ['user', ctx.user.id], data: { name } })
    await tellSignInChanged(ctx, ctx.user.id, 'A passkey was removed')
  })

/** For startAuthentication() of the browser, which offers the passkeys it has for this site. */
export async function passkeyOptions(ctx: Context): Promise<ForBrowser<typeof generateAuthenticationOptions>> {
  limit(`passkey|${ctx.ip}`, 60, 60)
  const options = await generateAuthenticationOptions({ rpID: site, userVerification: 'required' })
  await startSession(ctx, null, { challenge: options.challenge })
  return options
}

export async function logInWithPasskey(ctx: Context, response: AuthenticationResponseJSON, remember: boolean): Promise<void> {
  const fail = (): never => fieldErrors({ email: 'This passkey does not work here. Log in with your password.' })
  if (ctx.session?.user_id !== null) return fail()
  const challenge = await takeChallenge(ctx)
  if (!challenge) return fail()
  const key = await ctx.db.selectFrom('passkeys').selectAll().where('credential_id', '=', response.id).executeTakeFirst()
  if (!key) return fail()
  const answer = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: site,
    requireUserVerification: true,
    credential: { id: key.credential_id, publicKey: new Uint8Array(Buffer.from(key.public_key, 'base64url')), counter: key.counter, transports: transportsOf(key.transports) },
  }).catch(() => null)
  if (!answer?.verified) {
    await audit(ctx, 'user.login_failed', { subject: ['user', key.user_id], userId: null })
    return fail()
  }
  await ctx.db.updateTable('passkeys').set({ counter: answer.authenticationInfo.newCounter, last_used_at: new Date() }).where('id', '=', key.id).execute()
  const user = await ctx.db.selectFrom('users').select(userColumns).where('id', '=', key.user_id).executeTakeFirstOrThrow()
  if (user.suspended_at !== null || user.erased_at !== null) fieldErrors({ email: 'This account is suspended.' })
  await enter(ctx, user, remember)
}

/** Each one is good for one answer. */
async function takeChallenge(ctx: Context): Promise<string | null> {
  const challenge = ctx.session?.data.challenge ?? null
  if (challenge) await keep(ctx, { challenge: null })
  return challenge
}
