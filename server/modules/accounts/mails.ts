import { z } from 'zod'
import { audit } from '../../core/audit.ts'
import type { Context } from '../../core/context.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { sendMail } from '../../core/mail.ts'
import { settings } from '../../core/settings.ts'
import { invitationDays, invitationUrl, linkMinutes, newResetLink, verifyUrl } from './links.ts'
import { noPassword } from './passwords.ts'

/** The emails about an account itself. Nobody can switch them off, and they also go to people who cannot log in yet. */

const about = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['verify', 'reset', 'invitation']), userId: z.number() }),
  z.object({ kind: z.literal('sign-in-changed'), userId: z.number(), what: z.string() }),
  z.object({ kind: z.literal('email-changed'), to: z.string() }),
])

/** A link in an email opens the account, so it is made here at the last moment and never waits in the queue. */
export const accountMail = defineJob({
  name: 'accounts.mail',
  data: about,
  async run(ctx, data) {
    const site = await settings.get(ctx, 'site_name')
    const support = await settings.get(ctx, 'support_email')
    if (data.kind === 'email-changed') {
      return sendMail(ctx, data.to, {
        subject: 'Your email address was changed',
        lines: [
          `The email address of your account on ${site} was changed. Messages no longer come to this address.`,
          support ? `If you did not do this, write to ${support} at once.` : 'If you did not do this, tell the people who run the site at once.',
        ],
      })
    }

    const person = await ctx.db
      .selectFrom('users')
      .select(['id', 'name', 'email', 'password', 'email_verified_at'])
      .where('id', '=', data.userId)
      .where('erased_at', 'is', null)
      .executeTakeFirst()
    if (!person) return
    switch (data.kind) {
      case 'verify':
        if (person.email_verified_at !== null) return
        return sendMail(ctx, person.email, {
          subject: 'Confirm your email address',
          lines: [`Open this link to confirm that this is your address on ${site}.`],
          button: { label: 'Confirm email address', url: verifyUrl(person) },
          after: [`The link stops working after ${linkMinutes} minutes.`, 'If you did not make an account, there is nothing else to do.'],
        })
      case 'reset':
        return sendMail(ctx, person.email, {
          subject: 'Choose a new password',
          lines: [`Somebody asked for a new password for your account on ${site}.`],
          button: { label: 'Choose a new password', url: await newResetLink(ctx, person.email) },
          after: [`The link stops working after ${linkMinutes} minutes.`, 'If it was not you, there is nothing else to do.'],
        })
      case 'invitation':
        if (person.email_verified_at !== null) return
        return sendMail(ctx, person.email, {
          subject: `Your account on ${site}`,
          greeting: `Hello ${person.name}`,
          lines: [`An account has been made for you on ${site}. Choose a password to start using it.`],
          button: { label: 'Choose a password', url: invitationUrl(person) },
          after: [`The link works once and stops working after ${invitationDays} days.`],
        })
      case 'sign-in-changed':
        return sendMail(ctx, person.email, {
          subject: data.what,
          lines: [
            `This is about your account on ${site}. ${data.what}.`,
            'If you did this, there is nothing else to do.',
            `If you did not do this, choose a new password at once with "Forgot your password?" and ${support ? `write to ${support}` : 'tell the people who run the site'}.`,
          ],
        })
    }
  },
})

const send = (ctx: Context, data: z.infer<typeof about>) => enqueue(ctx, 'accounts.mail', data)

export const sendVerifyLink = (ctx: Context, userId: number) => send(ctx, { kind: 'verify', userId })
/** Null does the same work for nobody, so the time does not show whether an address has an account. */
export const sendResetLink = (ctx: Context, userId: number | null) => send(ctx, { kind: 'reset', userId: userId ?? 0 })
/** The new password that nobody knows ends every earlier invitation. */
export async function sendInvitation(ctx: Context, userId: number): Promise<void> {
  await ctx.db
    .updateTable('users')
    .set({ password: await noPassword() })
    .where('id', '=', userId)
    .execute()
  await send(ctx, { kind: 'invitation', userId })
}
/** So they find out when it was not them. `what`: "Your password was changed". */
export const tellSignInChanged = (ctx: Context, userId: number, what: string) => send(ctx, { kind: 'sign-in-changed', userId, what })
/** To the old address. It does not say what the new one is. */
export const tellEmailChanged = (ctx: Context, to: string) => send(ctx, { kind: 'email-changed', to })

/**
 * For site staff: a link to choose a password. Somebody who never joined gets the invitation again, because only that
 * confirms the address. Ask user.resetSignIn first.
 */
export async function sendPasswordLink(ctx: Context, person: { id: number; email_verified_at: Date | null }): Promise<void> {
  await (person.email_verified_at ? sendResetLink(ctx, person.id) : sendInvitation(ctx, person.id))
  await audit(ctx, 'user.password_link_sent', { subject: ['user', person.id] })
}
