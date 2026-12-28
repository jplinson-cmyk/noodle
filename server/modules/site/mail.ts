import { config } from '../../config.ts'
import type { PersonContext } from '../../core/context.ts'
import { forget, limit } from '../../core/limits.ts'
import { log, safeError } from '../../core/log.ts'
import { mailWorks, sendMail } from '../../core/mail.ts'
import { settings } from '../../core/settings.ts'

/** How this server sends email, and one that proves it. The connection itself is in .env. */

export async function mailFacts(ctx: PersonContext) {
  const { mailer, host, port, from } = config.mail
  const all = await settings.all(ctx)
  return {
    works: mailWorks,
    method: mailer,
    server: mailWorks ? `${host}:${port}` : null,
    sender: `${all.mail_from_name ?? all.site_name} <${from}>`,
    replyTo: all.mail_reply_to ?? all.support_email,
  }
}

/** Only ever to the person who asks, so nobody can use it to write to others. */
export async function testMail(ctx: PersonContext): Promise<{ tone: 'success' | 'danger'; text: string }> {
  const { email, id } = ctx.user
  const site = await settings.get(ctx, 'site_name')
  const key = `test-mail|${id}`
  limit(key, 5, 60)
  try {
    await sendMail(ctx, email, { subject: `Test email from ${site}`, lines: [`This is a test. Email from ${site} works.`] })
  } catch (error) {
    // Whoever is still looking for the right connection tries again and again.
    forget(key)
    log.warn('A test email could not be sent.', { error })
    return { tone: 'danger', text: `It could not be sent: ${safeError(error).message.slice(0, 500)}` }
  }
  return {
    tone: 'success',
    text: mailWorks ? `Sent to ${email}. If it does not arrive, look in the spam folder.` : 'Written to the folder "mail" on the server. Nothing was sent.',
  }
}
