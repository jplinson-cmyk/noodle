import type { z } from 'zod'
import type { acceptInvitationForm, changePasswordForm, resetPasswordForm, signUpForm } from '../../../shared/accounts.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing, refuse } from '../../core/errors.ts'
import { hit, limit, waitFor } from '../../core/limits.ts'
import { mailWorks } from '../../core/mail.ts'
import { endSession, endSessions, userColumns } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { addressTaken, checkNewAddress } from './addresses.ts'
import { answerProblems, answersForForm, saveAnswers, signUpFields, viewField } from './custom-fields.ts'
import { isInvitationLink, isVerifyLink, type Signature, takeResetToken } from './links.ts'
import { sendPasswordLink, sendResetLink, sendVerifyLink } from './mails.ts'
import { checkCurrentPassword, checkNewPassword, hashPassword, isPassword, passwordRules, setPassword } from './passwords.ts'
import { enter, forgetWrongTries } from './sign-in.ts'

/** Getting an account, and getting back into it. */

/** shortcut: one number for every site, enough for two classes on one network. Make it a setting when larger groups sign up together. */
const accountsPerHour = 60

const demandOpenRegistration = async (ctx: Context): Promise<void> => {
  if (!(await settings.get(ctx, 'registration_open'))) missing()
}

export async function signUpPage(ctx: Context) {
  await demandOpenRegistration(ctx)
  const fields = await signUpFields(ctx)
  return { notice: await settings.get(ctx, 'registration_notice'), rules: await passwordRules(ctx), fields: fields.map(viewField), custom: await answersForForm(ctx, null, fields) }
}

export async function signUp(ctx: Context, form: z.infer<typeof signUpForm>): Promise<void> {
  await demandOpenRegistration(ctx)
  const often = 'Too many new accounts were made from your network.'
  // The form says when an address has an account, so nobody may try a whole list of them.
  limit(`sign-up-try|${ctx.ip}`, 5 * accountsPerHour, 3600, often)

  const fields = await signUpFields(ctx)
  await checkNewAddress(ctx, form.email)
  await checkNewPassword(ctx, form.password)
  // A required answer that is left out is asked for right after logging in: see ready.ts.
  const problems = await answerProblems(ctx, fields, form.custom, { strict: false, userId: null })
  if (Object.keys(problems).length > 0) fieldErrors(problems)
  // Each account sends an email to an address that nobody has checked.
  limit(`sign-up|${ctx.ip}`, accountsPerHour, 3600, often)

  const password = await hashPassword(form.password)
  const [country, city, email_notifications] = await Promise.all((['default_country', 'default_city', 'default_email_notifications'] as const).map((key) => settings.get(ctx, key)))
  const user = await inTransaction(ctx, async (ctx) => {
    const user = await ctx.db
      .insertInto('users')
      .values({ name: form.name, email: form.email, password, country: country as string | null, city: city as string | null, email_notifications: email_notifications as boolean })
      .onConflict((same) => same.doNothing())
      .returning(userColumns)
      .executeTakeFirst()
    if (!user) return addressTaken()
    await saveAnswers(ctx, user.id, fields, form.custom)
    await audit(ctx, 'user.created', { subject: ['user', user.id], userId: user.id })
    await sendVerifyLink(ctx, user.id)
    return user
  })
  await enter(ctx, user, false)
}

/* The address */

/** Also for changing the address in the profile: each one sends an email. */
export function limitAddressMails(ctx: PersonContext): void {
  const key = `address-mails|${ctx.user.id}`
  if (waitFor(key, 6) > 0) fieldErrors({ email: 'Too many tries. Wait a minute, then try again.' })
  hit(key, 60)
}

export async function resendVerifyLink(ctx: PersonContext): Promise<void> {
  if (ctx.user.email_verified_at !== null) return
  limitAddressMails(ctx)
  await sendVerifyLink(ctx, ctx.user.id)
}

export async function verifyEmail(ctx: PersonContext, link: { id: number; hash: string } & Signature): Promise<void> {
  if (!isVerifyLink(ctx.user, link)) refuse('This link does not work any more. Ask for a new one.')
  if (ctx.user.email_verified_at !== null) return
  await ctx.db.updateTable('users').set({ email_verified_at: new Date() }).where('id', '=', ctx.user.id).where('email', '=', ctx.user.email).execute()
}

/* A forgotten password */

/** Says nothing about whether the address has an account. */
export async function forgotPassword(ctx: Context, email: string): Promise<void> {
  limit(`forgot|${email}|${ctx.ip}`, 5, 3600)
  limit(`forgot-address|${ctx.ip}`, 60, 3600)
  const user = await ctx.db.selectFrom('users').select('id').where('email', '=', email).where('erased_at', 'is', null).executeTakeFirst()
  // At most one email a minute, whoever asks.
  const key = `forgot-mail|${email}`
  const sentJustNow = waitFor(key, 1) > 0
  if (!sentJustNow) hit(key, 60)
  await sendResetLink(ctx, sentJustNow ? null : (user?.id ?? null))
}

export async function resetPassword(ctx: Context, { token, email, password }: z.infer<typeof resetPasswordForm>): Promise<void> {
  limit(`reset|${ctx.ip}`, 60, 3600)
  // First, so a password that is refused does not use up the link.
  await checkNewPassword(ctx, password)
  await inTransaction(ctx, async (ctx) => {
    const user = await ctx.db
      .selectFrom('users')
      .select(['id', 'must_change_password', 'email_verified_at'])
      .where('email', '=', email)
      .where('erased_at', 'is', null)
      .executeTakeFirst()
    if (!(await takeResetToken(ctx, email, token)) || !user) return fieldErrors({ email: 'This password reset link is invalid.' })
    if (user.must_change_password) await demandOther(ctx, user.id, password)
    await setPassword(ctx, user.id, password, { own: true })
    // The link came to this address, so it is theirs.
    await ctx.db
      .updateTable('users')
      .set({ email_verified_at: user.email_verified_at ?? new Date() })
      .where('id', '=', user.id)
      .execute()
    await audit(ctx, 'user.password_reset', { subject: ['user', user.id], userId: user.id })
  })
  forgetWrongTries(ctx, email)
}

/** An administrator asked for a new password because somebody may know this one. */
async function demandOther(ctx: Context, userId: number, password: string): Promise<void> {
  const { password: now } = await ctx.db.selectFrom('users').select('password').where('id', '=', userId).executeTakeFirstOrThrow()
  if (await isPassword(password, now)) fieldErrors({ password: 'Choose a password you have not used here before.' })
}

/* A password an administrator asked for */

/**
 * Whether the new password is chosen through an emailed link, because a stranger may know the old one. Not when the site
 * sends no email, or when nobody but the administrator who made the account ever vouched for the address.
 */
const byLink = ({ user }: PersonContext): boolean => mailWorks && user.email_verified_at !== null && user.created_at !== null && user.email_verified_at > user.created_at

export const choosePasswordPage = async (ctx: PersonContext) => ({
  asked: ctx.user.must_change_password,
  byLink: byLink(ctx),
  email: ctx.user.email,
  rules: await passwordRules(ctx),
})

/** Sends the link and logs out: the page behind it is for people who are logged out. */
export async function sendMyPasswordLink(ctx: PersonContext): Promise<void> {
  if (!ctx.user.must_change_password || !byLink(ctx)) refuse()
  limit(`own-password-link|${ctx.user.id}`, 3, 600)
  await sendPasswordLink(ctx, ctx.user)
  await endSession(ctx)
}

export async function choosePassword(ctx: PersonContext, { current_password, password }: z.infer<typeof changePasswordForm>): Promise<void> {
  if (!ctx.user.must_change_password || ctx.user.email_verified_at === null || byLink(ctx)) refuse()
  await checkCurrentPassword(ctx, current_password)
  await checkNewPassword(ctx, password)
  if (password === current_password) fieldErrors({ password: 'Choose a password you have not used here before.' })
  await setPassword(ctx, ctx.user.id, password, { own: true })
}

/* An invitation */

async function invited(ctx: Context, { user, ...link }: Pick<z.infer<typeof acceptInvitationForm>, 'user' | 'key' | 'expires' | 'signature'>) {
  const person = await ctx.db
    .selectFrom('users')
    .select(['id', 'name', 'email', 'password'])
    .where('id', '=', user)
    .where('email_verified_at', 'is', null)
    .where('suspended_at', 'is', null)
    .where('erased_at', 'is', null)
    .executeTakeFirst()
  return person && isInvitationLink(person, link) ? person : null
}

/** Null: the link was used before, is too old or was never right. */
export async function invitationPage(ctx: Context, link: Parameters<typeof invited>[1]) {
  limit(`invitation|${ctx.ip}`, 300, 3600)
  const person = await invited(ctx, link)
  return person && { name: person.name, email: person.email, rules: await passwordRules(ctx) }
}

export async function acceptInvitation(ctx: Context, form: z.infer<typeof acceptInvitationForm>): Promise<void> {
  limit(`invitation|${ctx.ip}`, 300, 3600)
  const person = await invited(ctx, form)
  if (!person) return refuse('This link does not work any more. Ask the people who run the site for a new one.')
  await checkNewPassword(ctx, form.password)
  const hashed = await hashPassword(form.password)
  await inTransaction(ctx, async (ctx) => {
    // The old password in the condition, so two clicks on the link do not both count.
    const { numUpdatedRows } = await ctx.db
      .updateTable('users')
      .set({ password: hashed, email_verified_at: new Date(), updated_at: new Date() })
      .where('id', '=', person.id)
      .where('password', '=', person.password)
      .executeTakeFirst()
    if (numUpdatedRows === 0n) refuse('This link does not work any more. Ask the people who run the site for a new one.')
    await endSessions(ctx, person.id)
  })
}
