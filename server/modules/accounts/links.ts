import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from '../../config.ts'
import type { Context } from '../../core/context.ts'
import { appKey } from '../../core/secret.ts'

/** The links in the emails about an account. The addresses are those of Noodle 1. */

export const linkMinutes = 60
export const invitationDays = 7

const stamp = (...parts: (string | number)[]): string => createHmac('sha256', appKey()).update(JSON.stringify(parts)).digest('hex')
const sameText = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** An address of this site that works until a moment and cannot be changed. */
function signed(path: string, minutes: number): string {
  const expires = String(Math.floor(Date.now() / 1000) + minutes * 60)
  return new URL(`${path}?expires=${expires}&signature=${stamp(path, expires)}`, config.url).href
}
const isSigned = (path: string, { expires, signature }: Signature): boolean => Number(expires) > Date.now() / 1000 && sameText(signature, stamp(path, expires))

export type Signature = { expires: string; signature: string }

type Person = { id: number; email: string }
/** Changes with the address, so a link sent to an earlier one does not confirm the new one. */
const verifyPath = ({ id, email }: Person) => `/email/verify/${id}/${stamp('verify', id, email)}`
export const verifyUrl = (person: Person): string => signed(verifyPath(person), linkMinutes)
export const isVerifyLink = (person: Person, link: { id: number; hash: string } & Signature): boolean =>
  link.id === person.id && verifyPath(person) === `/email/verify/${link.id}/${link.hash}` && isSigned(verifyPath(person), link)

type Invited = Person & { password: string }
/** Changes with the password, so a link works once and a newer invitation ends the earlier ones. */
const invitationKey = ({ id, email, password }: Invited) => stamp('invitation', id, email, password)
export const invitationUrl = (person: Invited): string => signed(`/invitations/${person.id}/${invitationKey(person)}`, invitationDays * 24 * 60)
export const isInvitationLink = (person: Invited, link: { key: string } & Signature): boolean =>
  sameText(link.key, invitationKey(person)) && isSigned(`/invitations/${person.id}/${link.key}`, link)

/** Only what cannot be turned back into the link is kept. A new one ends the one before. */
export async function newResetLink(ctx: Context, email: string): Promise<string> {
  const token = randomBytes(32).toString('hex')
  const row = { token: sha256(token), created_at: new Date() }
  await ctx.db
    .insertInto('password_reset_tokens')
    .values({ email, ...row })
    .onConflict((old) => old.column('email').doUpdateSet(row))
    .execute()
  return new URL(`/reset-password/${token}?email=${encodeURIComponent(email)}`, config.url).href
}

/** Takes the token away when it is the right one, so two people with the same link do not both use it. */
export async function takeResetToken(ctx: Context, email: string, token: string): Promise<boolean> {
  const { numDeletedRows } = await ctx.db
    .deleteFrom('password_reset_tokens')
    .where('email', '=', email)
    .where('token', '=', sha256(token))
    .where('created_at', '>', new Date(Date.now() - linkMinutes * 60_000))
    .executeTakeFirst()
  return numDeletedRows > 0n
}
