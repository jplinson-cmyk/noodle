import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { sendInvitation } from './mails.ts'
import { noPassword } from './passwords.ts'

/** Site staff make an account for somebody, who gets a mail to choose a password. The name and the address went through nameField and emailField. */
export async function invite(ctx: Context, person: { name: string; email: string; site_role: 'admin' | 'manager' | 'member' }): Promise<number> {
  const password = await noPassword()
  const now = new Date()
  return inTransaction(ctx, async (ctx) => {
    const user = await ctx.db
      .insertInto('users')
      .values({ ...person, password, created_at: now, updated_at: now })
      .onConflict((taken) => taken.column('email').doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!user) return fieldErrors({ email: 'The email has already been taken.' })
    await audit(ctx, 'user.created', { subject: ['user', user.id], data: { role: person.site_role } })
    await sendInvitation(ctx, user.id)
    return user.id
  })
}
