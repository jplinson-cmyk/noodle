import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import { z } from 'zod'
import { config } from '../config.ts'
import { me } from '../rights/facts.ts'
import { managesSite } from '../rights/roles.ts'
import type { Course } from './activities.ts'
import type { Context } from './context.ts'
import { found, missing } from './errors.ts'
import { defineJob, enqueue } from './jobs.ts'
import { sendMail } from './mail.ts'
import { all } from './module.ts'
import { preferences } from './preferences.ts'
import { settings } from './settings.ts'
import { oneOf } from './standing.ts'

/* What modules bring */

export type Channel = 'web' | 'mail'

/** One kind of notice a person can choose about. A module lists its own under `notices` in defineModule. */
export type NoticeType = {
  /** 'assignment.due'. Stored with what people chose, so it never changes. */
  key: string
  /** The heading it stands under in the preferences: 'Assignment', 'Course', 'Forum', 'Grades', 'Messages', 'System'. */
  group: string
  label: string
  /** On from the start, off from the start, or null when this channel does not exist. True when left out. */
  web?: boolean | null
  mail?: boolean | null
  /** Only people who teach somewhere see it in their preferences. */
  staff?: boolean
  /**
   * Who of these people still gets it, asked just before it is sent, so what changed in the meantime counts. With this,
   * the bell too waits for the worker. `data` is what notify() was given. Suspended people are never asked about.
   */
  still?: (ctx: Context, userIds: number[], data: Record<string, unknown>) => Promise<number[]>
  /** The email as it is when it goes out, for words that can still change or differ for each person. */
  letter?: (ctx: Context, userId: number, data: Record<string, unknown>) => Promise<Letter>
}

/** What the email says. Left out: the title of the notice as subject and first line, and a button to its page. */
const letter = z.object({
  subject: z.string().optional(),
  greeting: z.string().optional(),
  /** Plain text, one paragraph each. */
  lines: z.array(z.string()).optional(),
  /** Under the lines. The only part that can have links and headings. */
  markdown: z.string().optional(),
  /** The words on the button. Null: no button. */
  button: z.string().nullish(),
  /** Paragraphs under the button, such as why somebody gets this. */
  after: z.array(z.string()).optional(),
})
export type Letter = z.infer<typeof letter>

const noticeSchema = z.object({
  type: z.string(),
  title: z.string(),
  /** A second line, in the bell. */
  body: z.string().nullish(),
  /** A page of this site, such as '/courses/3'. */
  url: z.string().startsWith('/'),
  courseId: z.number().nullish(),
  /** Who sent it and who it is about, so it goes when that account is erased. */
  senderId: z.number().optional(),
  aboutId: z.number().optional(),
  mail: letter.optional(),
  /** For `still` and `letter` of the type. Ids, never a whole text. */
  data: z.record(z.string(), z.unknown()).optional(),
})

export type Notice = z.infer<typeof noticeSchema> & {
  /** One channel only. */
  only?: Channel
  /** Not before this moment. mailAt is for the email alone. */
  at?: Date | null
  mailAt?: Date | null
  /** With a key, a person gets it once, however often this is called: `due ${activity.id} ${due.getTime()}`. */
  once?: string
}

type KnownType = NoticeType & { web: boolean | null; mail: boolean | null; staff: boolean }

/** Every kind of notice this site has. Kinds that are not in it are always sent: nobody can choose about them. */
export const noticeTypes = (): KnownType[] => all('notices').map((type) => ({ web: true, mail: true, staff: false, ...type }))
const typeOf = (key: string): KnownType | undefined => noticeTypes().find((type) => type.key === key)

/* Sending */

/** Bell, email and what people chose. In the transaction around it, so nothing is sent about a change that was taken back. */
export async function notify(ctx: Context, userIds: number | number[], { only, at, mailAt = at, once, ...rest }: Notice): Promise<void> {
  const notice = noticeSchema.parse(rest)
  const ids = await notToldYet(ctx, [...new Set([userIds].flat())], notice.type, once)
  if (ids.length === 0) return

  const later = Boolean(typeOf(notice.type)?.still || at)
  const waits = later && String(at) === String(mailAt)
  if (only !== 'mail' && !later) await ring(ctx, ids, notice)
  if (only !== 'mail' && later) await enqueue(ctx, 'notices.send', { userIds: ids, notice, channels: waits && !only ? ['web', 'mail'] : ['web'] }, { at })
  if (only !== 'web' && !(waits && !only)) await enqueue(ctx, 'notices.send', { userIds: ids, notice, channels: ['mail'] }, { at: mailAt })
}

/** Remembered apart from the bell, where people can remove a notice or have turned its kind off. */
async function notToldYet(ctx: Context, userIds: number[], type: string, once: string | undefined): Promise<number[]> {
  if (once === undefined || userIds.length === 0) return userIds
  const now = new Date()
  const rows = userIds.map((id) => ({
    id: createHash('sha256').update(`${type} ${once} ${id}`).digest('hex').slice(0, 32),
    type: 'once',
    notifiable_type: 'once',
    notifiable_id: id,
    data: '{}',
    created_at: now,
  }))
  const added = await ctx.db
    .insertInto('notifications')
    .values(rows)
    .onConflict((conflict) => conflict.column('id').doNothing())
    .returning('notifiable_id')
    .execute()
  return added.map((row) => row.notifiable_id)
}

/** The bell. */
async function ring(ctx: Context, userIds: number[], notice: z.infer<typeof noticeSchema>): Promise<void> {
  const now = new Date()
  const { type, title, body, url, courseId, senderId, aboutId } = notice
  const data = JSON.stringify({ title, body: body ?? undefined, url, course_id: courseId ?? undefined, sender_id: senderId, about_id: aboutId })
  const rows = (await whoGets(ctx, 'web', userIds, notice)).map((id) => ({
    id: randomUUID(),
    type,
    notifiable_type: 'user',
    notifiable_id: id,
    data,
    created_at: now,
    updated_at: now,
  }))
  for (let from = 0; from < rows.length; from += 1000) {
    await ctx.db
      .insertInto('notifications')
      .values(rows.slice(from, from + 1000))
      .execute()
  }
}

async function whoGets(ctx: Context, channel: Channel, userIds: number[], notice: Pick<Notice, 'type' | 'data'>): Promise<number[]> {
  const type = typeOf(notice.type)
  if (type?.[channel] === null) return []

  const people = await ctx.db
    .selectFrom('users')
    .select(['id', 'email_notifications'])
    .where('id', '=', oneOf(userIds))
    .where('suspended_at', 'is', null)
    .where('erased_at', 'is', null)
    .orderBy('id')
    .execute()
  const chosen = await ctx.db
    .selectFrom('user_preferences')
    .select(['user_id', 'name', 'value'])
    .where('user_id', '=', oneOf(userIds))
    .where('name', 'in', ['notify.disabled', `notify.${notice.type}.${channel}`])
    .execute()
  const choices = new Map(chosen.map((row) => [`${row.user_id} ${row.name}`, JSON.parse(row.value ?? 'null')]))
  const wants = (id: number) => !type || (!choices.get(`${id} notify.disabled`) && (choices.get(`${id} notify.${notice.type}.${channel}`) ?? type[channel]))

  const ids = people.filter((person) => wants(person.id) && (channel === 'web' || !type || person.email_notifications)).map((person) => person.id)
  return ids.length > 0 && type?.still ? type.still(ctx, ids, notice.data ?? {}) : ids
}

const sendNotices = defineJob({
  name: 'notices.send',
  data: z.object({ userIds: z.array(z.number()), channels: z.array(z.enum(['web', 'mail'])), notice: noticeSchema }),
  async run(ctx, { userIds, channels, notice }) {
    // One transaction, so a second try after an error tells nobody twice.
    await ctx.db.transaction().execute(async (db) => {
      const inside = { ...ctx, db }
      if (channels.includes('web')) await ring(inside, userIds, notice)
      // An email each, so one address that fails does not hold up or repeat the others.
      if (channels.includes('mail')) for (const userId of await whoGets(inside, 'mail', userIds, notice)) await enqueue(inside, 'notices.mail', { userId, notice })
    })
  },
})

const mailNotice = defineJob({
  name: 'notices.mail',
  data: z.object({ userId: z.number(), notice: noticeSchema }),
  async run(ctx, { userId, notice }) {
    const person = await ctx.db.selectFrom('users').select('email').where('id', '=', userId).where('suspended_at', 'is', null).where('erased_at', 'is', null).executeTakeFirst()
    if (!person) return
    const type = typeOf(notice.type)
    const { subject = notice.title, lines = [notice.title], button = 'Open', ...more } = (await type?.letter?.(ctx, userId, notice.data ?? {})) ?? notice.mail ?? {}

    await sendMail(ctx, person.email, {
      ...more,
      subject,
      lines,
      ...(button === null ? {} : { button: { label: button, url: notice.url } }),
      ...(type && { footer: `You can turn off these emails under Preferences, Notifications: ${new URL('/preferences/notifications', config.url)}` }),
    })
  },
})

/** The jobs of this file. */
export const noticeJobs = [sendNotices, mailNotice]

/* The bell and the page with all notices. Always those of the reader, so nobody can reach another person's. */

export type NoticeRow = { id: string; type: string; title: string; body: string | null; read: boolean; created_at: Date }

const mine = (ctx: Context) => ctx.db.selectFrom('notifications').where('notifiable_type', '=', 'user').where('notifiable_id', '=', me(ctx))
const unread = (ctx: Context) => mine(ctx).where('read_at', 'is', null)

const readRow = ({ id, type, data, read_at, created_at }: { id: string; type: string; data: string; read_at: Date | null; created_at: Date | null }): NoticeRow => {
  const { title = '', body = null } = JSON.parse(data) as { title?: string; body?: string | null }
  return { id, type, title, body, read: read_at !== null, created_at: created_at ?? new Date(0) }
}
const rowColumns = ['id', 'type', 'data', 'read_at', 'created_at'] as const

export async function unreadNotices(ctx: Context): Promise<number> {
  const { number } = await unread(ctx).select(sql<number>`count(*)`.as('number')).executeTakeFirstOrThrow()
  return number
}

/** The newest ones, for the bell. */
export const latestNotices = async (ctx: Context, most = 10): Promise<NoticeRow[]> =>
  (await mine(ctx).select(rowColumns).orderBy('created_at', 'desc').orderBy('id', 'desc').limit(most).execute()).map(readRow)

/** One page of all of them, 20 at a time. */
export async function listNotices(ctx: Context, { unreadOnly = false, page = 1 } = {}): Promise<{ rows: NoticeRow[]; total: number; hasUnread: boolean }> {
  const which = unreadOnly ? unread(ctx) : mine(ctx)
  const rows = await which
    .select(rowColumns)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(20)
    .offset((page - 1) * 20)
    .execute()
  const { total } = await which.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  return { rows: rows.map(readRow), total, hasUnread: (await unreadNotices(ctx)) > 0 }
}

/** Marks one as read and gives the page it is about. Null when that is not a page of this site. */
export async function openNotice(ctx: Context, id: string): Promise<string | null> {
  const { data } = await own(ctx, id)
  await markRead(ctx, id)
  const { url = '' } = JSON.parse(data) as { url?: string }
  // Never send someone elsewhere from stored data.
  const page = URL.canParse(url, config.url) ? new URL(url, config.url) : null
  return url && page?.origin === config.url.origin ? page.pathname + page.search + page.hash : null
}

export async function markRead(ctx: Context, id: string): Promise<void> {
  await own(ctx, id)
  await ctx.db.updateTable('notifications').set({ read_at: new Date() }).where('id', '=', id).where('read_at', 'is', null).execute()
}

export async function markAllRead(ctx: Context): Promise<void> {
  await ctx.db
    .updateTable('notifications')
    .set({ read_at: new Date() })
    .where('notifiable_type', '=', 'user')
    .where('notifiable_id', '=', me(ctx))
    .where('read_at', 'is', null)
    .execute()
}

export async function removeNotice(ctx: Context, id: string): Promise<void> {
  await own(ctx, id)
  await ctx.db.deleteFrom('notifications').where('id', '=', id).execute()
}

async function own(ctx: Context, id: string): Promise<{ data: string }> {
  if (!z.guid().safeParse(id).success) missing()
  return found(await mine(ctx).select('data').where('id', '=', id).executeTakeFirst())
}

/* What people choose */

export type NoticeChoices = {
  /** Everything a person can choose about is off. */
  disabled: boolean
  /** False: no emails at all, the bell stays. */
  email: boolean
  /** web and mail: null when this kind does not have that channel. */
  groups: { name: string; types: { key: string; label: string; web: boolean | null; mail: boolean | null }[] }[]
}

export async function noticeChoices(ctx: Context): Promise<NoticeChoices> {
  const user = found(ctx.user)
  const get = <Value>(name: string, otherwise: Value) => preferences.get(ctx, user.id, `notify.${name}`, otherwise)
  const teaches = await ctx.db.selectFrom('enrolments').select('id').where('user_id', '=', user.id).where('role', '!=', 'student').limit(1).executeTakeFirst()
  const shown = noticeTypes().filter((type) => !type.staff || teaches || managesSite(user))

  const types = await Promise.all(
    shown.map(async ({ key, group, label, web, mail }) => ({
      key,
      group,
      label,
      web: web === null ? null : await get(`${key}.web`, web),
      mail: mail === null ? null : await get(`${key}.mail`, mail),
    })),
  )
  const groups = [...Map.groupBy(types, (type) => type.group)].map(([name, some]) => ({ name, types: some.map(({ group: _, ...type }) => type) }))
  return { disabled: await get('disabled', false), email: user.email_notifications, groups }
}

/** One switch. A kind or channel that does not exist is a 404. */
export async function chooseNotice(ctx: Context, key: string, channel: Channel, on: boolean): Promise<void> {
  const type = typeOf(key)
  if (!type || type[channel] === null) missing()
  await preferences.set(ctx, me(ctx), `notify.${key}.${channel}`, on)
}

export const disableNotices = (ctx: Context, on: boolean): Promise<void> => preferences.set(ctx, me(ctx), 'notify.disabled', on)

export async function chooseEmail(ctx: Context, on: boolean): Promise<void> {
  await ctx.db.updateTable('users').set({ email_notifications: on, updated_at: new Date() }).where('id', '=', me(ctx)).execute()
}

/* "Send a message" to the people ticked in a list */

/** For the module people. */
export const courseNote: NoticeType = { key: 'course.note', group: 'Course', label: 'Notes from staff to several people' }

export const bulkText = z.string().trim().min(1, 'Write a message.').max(4000, 'Write at most 4000 characters.')

type SendMessage = (ctx: Context, userIds: number[], text: string) => Promise<void>
let sendMessage: SendMessage | null = null

/** For the module messages: how a message from the reader gets into the conversation with each of these people. */
export const sendMessagesWith = (send: SendMessage): void => {
  sendMessage = send
}

/** Callers pick the people from a list the reader may see. As a message, or as a notice when messages are turned off. Gives the number of people. */
export async function bulkMessage(ctx: Context, course: Pick<Course, 'id' | 'title'>, userIds: number[], given: string): Promise<number> {
  const from = found(ctx.user)
  const text = bulkText.parse(given)
  const people = await ctx.db
    .selectFrom('users')
    .select('id')
    .where('id', '=', oneOf(userIds))
    .where('id', '!=', from.id)
    .where('suspended_at', 'is', null)
    .where('erased_at', 'is', null)
    .orderBy('id')
    .execute()
  const ids = people.map((person) => person.id)

  if (sendMessage && (await settings.get(ctx, 'messaging_enabled'))) {
    await sendMessage(ctx, ids, text)
  } else {
    await notify(ctx, ids, {
      type: courseNote.key,
      title: `${from.name}: ${course.title}`,
      body: text,
      url: `/courses/${course.id}`,
      courseId: course.id,
      senderId: from.id,
      mail: { subject: `Message about ${course.title}`, lines: [`${from.name} wrote:`, ...text.split(/\n+/)], button: 'Open the course' },
    })
  }
  return ids.length
}
