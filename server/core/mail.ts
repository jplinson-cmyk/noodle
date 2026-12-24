import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createTransport } from 'nodemailer'
import { renderMarkdown } from '../../shared/markdown.ts'
import { config } from '../config.ts'
import type { Context } from './context.ts'
import { onDisk } from './files.ts'
import { settings } from './settings.ts'
import { escapeHtml } from './text.ts'

export type Mail = {
  subject: string
  greeting?: string
  /** Plain text, one paragraph each. */
  lines?: string[]
  /** Text that somebody wrote, such as a forum post. */
  markdown?: string
  /** A path of this site or a whole address. */
  button?: { label: string; url: string }
  /** Paragraphs under the button. */
  after?: string[]
  /** Small, at the end: why somebody gets this email and where to turn it off. */
  footer?: string
}

const { mailer, secure, host, port, user, password, from } = config.mail
const post =
  mailer === 'log' ? null : createTransport({ host, port, secure, connectionTimeout: 20_000, socketTimeout: 60_000, ...(user && { auth: { user, pass: password ?? '' } }) })

/** False: emails are only written to a folder on the server. */
export const mailWorks = post !== null

/** Sends one email now, which can take seconds and can fail. So call it from a job. */
export async function sendMail(ctx: Context, to: string | { email: string; name: string }, mail: Mail): Promise<void> {
  const site = await settings.get(ctx, 'site_name')
  const replyTo = (await settings.get(ctx, 'mail_reply_to')) ?? (await settings.get(ctx, 'support_email'))
  const message = {
    // As an object, so no sign in a name can add another address or header.
    from: { name: (await settings.get(ctx, 'mail_from_name')) ?? site, address: from },
    to: typeof to === 'string' ? { name: '', address: to } : { name: to.name, address: to.email },
    ...(replyTo && { replyTo: { name: '', address: replyTo } }),
    subject: mail.subject.replace(/\s+/g, ' '),
    ...write(mail, site),
  }
  if (post) return void (await post.sendMail(message))

  await mkdir(onDisk('mail'), { recursive: true })
  await writeFile(onDisk(`mail/${Date.now()}-${randomUUID()}.json`), JSON.stringify({ ...message, from: undefined, to: message.to.address }, null, 2))
}

const whole = (url: string) => new URL(url, config.url).href

/** Both forms of an email. Only what every mail program shows: no pictures, styles on the elements. */
export function write({ subject, greeting, lines = [], markdown, button, after = [], footer }: Mail, site: string): { text: string; html: string } {
  const paragraph = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text).replaceAll('\n', '<br>')}</p>`
  const link = button && whole(button.url)
  // Links inside the text can be paths of this site.
  const written = markdown && renderMarkdown(markdown).replace(/ (href|src)="(\/[^"]*)"/g, (_, name, path) => ` ${name}="${escapeHtml(whole(path.replaceAll('&amp;', '&')))}"`)

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f4f4f5;color:#1d2125;font:16px/1.5 Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left">
<tr><td style="padding:0 0 16px;font-weight:bold"><a href="${escapeHtml(whole('/'))}" style="color:#1d2125;text-decoration:none">${escapeHtml(site)}</a></td></tr>
<tr><td style="padding:24px;background:#ffffff;border:1px solid #dee2e6;border-radius:8px">
${greeting ? `<h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(greeting)}</h1>` : ''}
${lines.map(paragraph).join('\n')}
${written ?? ''}
${button ? `<p style="margin:24px 0"><a href="${escapeHtml(link as string)}" style="display:inline-block;padding:10px 20px;border-radius:6px;background:#0f6cbf;color:#ffffff;text-decoration:none">${escapeHtml(button.label)}</a></p>` : ''}
${after.map(paragraph).join('\n')}
${button ? `<p style="margin:16px 0 0;font-size:13px;color:#5f6368">If the button does not work, open this address: <a href="${escapeHtml(link as string)}" style="color:#0f6cbf;word-break:break-all">${escapeHtml(link as string)}</a></p>` : ''}
</td></tr>
${footer ? `<tr><td style="padding:16px 0;font-size:13px;color:#5f6368">${escapeHtml(footer).replaceAll('\n', '<br>')}</td></tr>` : ''}
</table></td></tr></table></body></html>`

  const text = [greeting, ...lines, markdown, button && `${button.label}: ${link}`, ...after, footer && `-- \n${footer}`].filter(Boolean).join('\n\n')
  return { text, html }
}
