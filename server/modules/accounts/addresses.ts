import type { Context } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { settings } from '../../core/settings.ts'

/** Which email addresses may get an account here. "school.org" also covers "mail.school.org". */
export async function isAllowedDomain(ctx: Context, email: string): Promise<boolean> {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase()
  const isIn = (list: string[]) => list.some((listed) => domain === listed || domain.endsWith(`.${listed}`))
  const allowed = parseDomains(await settings.get(ctx, 'allowed_email_domains'))
  return (allowed.length === 0 || isIn(allowed)) && !isIn(parseDomains(await settings.get(ctx, 'denied_email_domains')))
}

export const parseDomains = (list: string | null): string[] => [
  ...new Set(
    (list ?? '')
      .toLowerCase()
      .split(/[\s,;]+/)
      .map((domain) => domain.replace(/^[@.]+/, ''))
      .filter(Boolean),
  ),
]

/** Stops with a message under the field. exceptFor: whose address it is now. */
export async function checkNewAddress(ctx: Context, email: string, exceptFor = 0): Promise<void> {
  if (!(await isAllowedDomain(ctx, email))) fieldErrors({ email: 'Addresses at this email domain cannot be used on this site.' })
  if (await ctx.db.selectFrom('users').select('id').where('email', '=', email).where('id', '!=', exceptFor).executeTakeFirst()) addressTaken()
}

export const addressTaken = (): never => fieldErrors({ email: 'The email has already been taken.' })
