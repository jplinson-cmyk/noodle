import { z } from 'zod'
import { emailField, nameField } from '../shared/accounts.ts'
import { systemContext } from './core/context.ts'
import { FieldErrors } from './core/errors.ts'
import { connect } from './db/client.ts'
import { migrate } from './db/migrate.ts'
import { invite } from './modules/accounts/invite.ts'
import { invitationDays, invitationUrl } from './modules/accounts/links.ts'
// The jobs that send the mail.
import './modules/index.ts'

/** node server/admin.ts "Full Name" name@example.com: makes an administrator, the first one too, when nobody can log in yet. */
const [name, email] = process.argv.slice(2)
const given = z.object({ name: nameField, email: emailField }).safeParse({ name, email })
const db = connect()
try {
  if (!given.success) throw new FieldErrors({ email: 'Give a full name and an email address: node server/admin.ts "Full Name" name@example.com' })
  await migrate(db)
  const id = await invite(systemContext(db), { ...given.data, site_role: 'admin' })
  const person = await db.selectFrom('users').select(['id', 'email', 'password']).where('id', '=', id).executeTakeFirstOrThrow()
  // Shown here because mail may not be set up yet when the first administrator is made.
  console.log(`Administrator created. Open this link within ${invitationDays} days to choose a password:\n${invitationUrl(person)}`)
} catch (error) {
  const cause = error instanceof Error && error.cause instanceof FieldErrors ? error.cause : error
  if (!(cause instanceof FieldErrors)) throw error
  console.error(cause.message)
  process.exitCode = 1
} finally {
  await db.destroy()
}
