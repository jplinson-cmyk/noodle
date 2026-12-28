import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'kysely'
import { beforeEach, expect, test } from 'vitest'
import { root } from '../../server/config.ts'
import { inTransaction } from '../../server/core/context.ts'
import { modules } from '../../server/core/module.ts'
import { noticeTypes } from '../../server/core/notify.ts'
import { asPerson } from '../../server/rights/facts.ts'
import { makeScene, refused, type Scene, type User } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const notice = (user: User, title: string, more: { url?: string; body?: string } = {}) =>
  s.t.make.notification({ notifiable_id: user.id, data: JSON.stringify({ title, url: '/calendar', ...more }), created_at: new Date() })

/** The ten minutes go by. */
async function mails() {
  await sql`update pgboss.job set start_after = now() - interval '1 second' where state = 'created'`.execute(s.t.db)
  await s.t.jobs.all()
  return (await s.t.mails()).map((mail) => mail.to)
}

test('the email about a message waits ten minutes, goes out once, and only while it is unread', async () => {
  const { t, ann, ben } = s
  await t.at('2026-03-02 09:00')
  const conversationId = await s.say(ann, ben, 'One')
  await s.say(ann, ben, 'Two')
  const waiting = await sql<{ at: Date }>`select start_after as at from pgboss.job where state = 'created'`.execute(t.db)
  expect(waiting.rows.map((row) => row.at)).toEqual([new Date('2026-03-02T09:10:00Z'), new Date('2026-03-02T09:10:00Z')])
  expect(await mails()).toEqual([ben.email])
  const [mail] = await t.mails()
  expect(mail).toMatchObject({ subject: 'Ann Archer sent you a message' })
  expect(mail?.text).toContain(`/messages/${conversationId}`)
  // The message icon already shows it, so the bell does not.
  expect(await t.notices(ben)).toEqual([])
})

test('whoever has read it, muted it, deleted it or shut messages off gets no email', async () => {
  const { t, ann, ben, as } = s
  const conversationId = await s.say(ann, ben, 'Read')
  await s.see(ben, conversationId)
  expect(await mails()).toEqual([])
  await s.say(ann, ben, 'Deleted')
  await as(ben).clear({ conversationId })
  expect(await mails()).toEqual([])
  await as(ben).mute({ conversationId, on: true })
  await s.say(ann, ben, 'Muted')
  expect(await mails()).toEqual([])
  await as(ben).mute({ conversationId, on: false })
  await s.see(ben, conversationId)
  await as(ben).notices.choose({ key: 'message.received', channel: 'mail', on: false })
  await s.say(ann, ben, 'Not wanted')
  expect(await mails()).toEqual([])
  await as(ben).notices.choose({ key: 'message.received', channel: 'mail', on: true })
  await s.see(ben, conversationId)
  await s.say(ann, ben, 'Turned off')
  await s.setting('messaging_enabled', false)
  expect(await mails()).toEqual([])
  await s.setting('messaging_enabled', true)
  await s.see(ben, conversationId)
  await s.say(ann, ben, 'At last')
  expect(await mails()).toEqual([ben.email])
  expect((await t.mails()).length).toBe(1)
})

test('a contact request rings the bell, and mails only who asked for that', async () => {
  const { ann, ben, teacher, as } = s
  await as(teacher).notices.choose({ key: 'message.contact_request', channel: 'mail', on: true })
  for (const { id } of [ben, teacher]) await as(ann).addContact({ userId: id })
  for (const one of [ben, teacher]) expect((await as(one).notices.latest()).map((row) => row.title)).toEqual(['Ann Archer wants to add you as a contact'])
  expect(await mails()).toEqual([teacher.email])
  expect((await s.t.mails())[0]?.text).toContain('/messages?view=requests')
})

test('the bell has the ten newest, and only a whole page has the rest', async () => {
  const { t, ann, ben, as } = s
  for (let n = 1; n <= 21; n++) {
    await t.at(new Date(Date.UTC(2026, 2, 2, 9, 0, n)))
    await notice(ann, `Notice ${n}`)
  }
  const theirs = await notice(ben, 'Private')
  expect((await as(ann).notices.latest()).map((row) => row.title)).toEqual(Array.from({ length: 10 }, (_, at) => `Notice ${21 - at}`))
  expect(await as(ann).notices.unread()).toBe(21)
  const page = (page: number, unreadOnly = false) => as(ann).notices.list({ page, unreadOnly })
  expect(await page(1)).toMatchObject({ total: 21, hasUnread: true, rows: { length: 20, 0: { title: 'Notice 21', read: false } } })
  const [oldest] = (await page(2)).rows
  expect(oldest?.title).toBe('Notice 1')
  await as(ann).notices.read({ id: oldest?.id ?? '' })
  expect(await page(1, true)).toMatchObject({ total: 20 })
  expect(await as(ann).notices.open({ id: oldest?.id ?? '' })).toBe('/calendar')

  await as(ann).notices.readAll()
  expect(await page(1)).toMatchObject({ total: 21, hasUnread: false })
  expect(await as(ann).notices.unread()).toBe(0)
  await as(ann).notices.remove({ id: oldest?.id ?? '' })
  expect(await page(1)).toMatchObject({ total: 20 })
  for (const change of ['open', 'read', 'remove'] as const) for (const id of [theirs.id, 'nonsense']) await refused(as(ann).notices[change]({ id }), 404)
  expect(await as(ben).notices.list({ page: 1, unreadOnly: true })).toMatchObject({ total: 1 })
})

test('no stored address leads to another site', async () => {
  for (const url of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'http://localhost.evil.example/x']) {
    expect(await s.as(s.ann).notices.open({ id: (await notice(s.ann, 'Look', { url })).id })).toBeNull()
  }
})

test('students choose about what they can get, staff about more, and nothing else can be chosen', async () => {
  const { ann, teacher, as } = s
  const keys = async (user: User) => (await as(user).notices.choices()).groups.flatMap((group) => group.types.map((type) => type.key))
  expect(await keys(ann)).toEqual(expect.arrayContaining(['message.received', 'message.contact_request', 'forum.announcement']))
  expect(await keys(ann)).not.toContain('assignment.received')
  expect(await keys(teacher)).toContain('assignment.received')
  const choose = (user: User, key: string, channel: 'web' | 'mail' = 'web') => as(user).notices.choose({ key, channel, on: false })
  await refused(choose(ann, 'made.up'), 404)
  await refused(choose(ann, 'message.received'), 404)
  await refused(choose(ann, 'assignment.received'), 404)
  await choose(teacher, 'assignment.received')
  await expect(choose(ann, 'forum.post', 'pigeon' as 'web')).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  await as(ann).notices.disable({ on: true })
  await as(ann).notices.allowEmail({ on: false })
  expect(await as(ann).notices.choices()).toMatchObject({ disabled: true, email: false })
  await as(s.ben).addContact({ userId: ann.id })
  expect(await as(ann).notices.latest()).toEqual([])
})

test('every notice in the program can be chosen, under its own name once', () => {
  const files = readdirSync(path.join(root, 'server'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
  const used = files.flatMap((file) =>
    [...readFileSync(path.join(root, 'server', file), 'utf8').matchAll(/\bnotify\([^;]*?\btype: '([a-z_]+\.[a-z_]+)'/g)].map(([, key]) => key as string),
  )
  const known = noticeTypes().map((type) => type.key)
  expect(used).toContain('message.received')
  // A new kind needs a line under `notices` in the module.ts of its module.
  expect(used.filter((key) => !known.includes(key))).toEqual([])
  expect(known.toSorted()).toEqual([...new Set(known)].toSorted())
  expect(known).toEqual(
    expect.arrayContaining([
      ...['message.received', 'message.contact_request', 'forum.post', 'forum.digest', 'forum.announcement', 'feedback.sent', 'grade.released', 'badge.awarded'],
      ...['assignment.received', 'assignment.marking_due', 'assignment.due', 'assignment.returned'],
      ...['course.added', 'enrolment.ending', 'course.note', 'course.copied', 'account.message', 'account.data_ready'],
    ]),
  )
})

test('"Your data" has what somebody wrote, never what others wrote to them', async () => {
  const { t, ann, ben, teacher, as } = s
  await s.say(ann, ben, 'Mine')
  await s.say(ben, ann, 'Yours')
  await as(ann).addContact({ userId: ben.id })
  await as(ben).acceptContact({ userId: ann.id })
  await as(ann).block({ userId: teacher.id })
  await notice(ann, 'A mark', { body: 'Astronomy' })
  const own = modules().find((module) => module.name === 'messages')
  const data = await own?.ownData?.(asPerson(t.ctx, await t.ctxOf(ann).then((ctx) => ctx.user)), ann.id)
  expect(data).toMatchObject({
    messages_sent: [{ body: 'Mine' }],
    contacts: ['Ben Baker'],
    blocked_users: ['Tess Teacher'],
    notifications: [{ title: 'A mark', body: 'Astronomy' }],
  })
})

test('erasing takes notes, contacts and blocks, and leaves others what was written to them', async () => {
  const { t, ann, ben, teacher, as } = s
  const conversationId = await s.say(ann, ben, 'For Ben')
  const notes = await s.say(ann, ann, 'Only mine')
  await as(ann).deleteMessages({ conversationId: notes, messageIds: (await s.read(ann, notes)).messages.map((message) => message.id) })
  await s.say(ann, ann, 'Also mine')
  await s.see(ann, notes)
  await as(ann).clear({ conversationId: notes })
  await as(ben).addContact({ userId: ann.id })
  await as(teacher).block({ userId: ann.id })
  const own = modules().find((module) => module.name === 'messages')
  await inTransaction(t.ctx, async (ctx) => own?.erase?.(ctx, ann.id))
  expect(await s.texts(ben, conversationId)).toEqual(['For Ben'])
  expect([await s.count('messages'), await s.count('contacts'), await s.count('message_deletions')]).toEqual([1, 0, 0])
  expect((await as(teacher).preferences()).blocked).toEqual([])
})
