import { beforeEach, expect, test } from 'vitest'
import { messagesRouter } from '../../server/modules/messages/router.ts'
import type { Api, Outcome, Role } from '../kit/index.ts'
import { makeScene, type Scene, type User } from './scene.ts'

/** Nobody outside a conversation can read it or change anything in it, whatever their role. */

const secret = 'The secret word is marmalade'
let s: Scene
let conversationId: number
let messageId: number
beforeEach(async () => {
  s = await makeScene()
  conversationId = await s.say(s.ann, s.ben, secret)
  messageId = (await s.read(s.ann, conversationId)).messages[0]?.id ?? 0
})

const everyone = (outcome: Outcome): Record<Role, Outcome> => ({
  ...{ guest: 'login', stranger: outcome, student: outcome, otherStudent: outcome },
  ...{ assistant: outcome, teacher: outcome, manager: outcome, administrator: outcome },
})
type Messages = Api['messages']

/** What needs a conversation: only its two members get an answer. */
const inside: Record<string, (api: Messages) => unknown> = {
  conversation: (api) => api.conversation({ conversationId, count: 50 }),
  send: (api) => api.send({ conversationId, body: 'Let me in' }),
  read: (api) => api.read({ conversationId, messageId }),
  star: (api) => api.star({ conversationId, on: true }),
  mute: (api) => api.mute({ conversationId, on: true }),
  deleteMessages: (api) => api.deleteMessages({ conversationId, messageIds: [messageId] }),
  clear: (api) => api.clear({ conversationId }),
}
/** What needs somebody who is known, or who asked, or who is blocked: 404 for a number that is nobody. */
const people = Object.fromEntries((['write', 'addContact', 'acceptContact', 'removeContact', 'block', 'unblock'] as const).map((name) => [name, (api: Messages) => api[name]({ userId: 999_999 })]))
/** What is only about the reader. */
const own: Record<string, (api: Messages) => unknown> = {
  list: (api) => api.list(),
  complete: (api) => api.complete(),
  search: (api) => api.search({ text: 'marmalade' }),
  contacts: (api) => api.contacts(),
  requests: (api) => api.requests(),
  preferences: (api) => api.preferences(),
  savePreferences: (api) => api.savePreferences({ privacy: 'courses', enter: true }),
}
const notice = { id: crypto.randomUUID() }
/** The bell stays when messages are turned off. */
const always: Record<string, (api: Messages) => unknown> = {
  unread: (api) => api.unread(),
  'notices.unread': (api) => api.notices.unread(),
  'notices.latest': (api) => api.notices.latest(),
  'notices.list': (api) => api.notices.list({ unreadOnly: false, page: 1 }),
  'notices.readAll': (api) => api.notices.readAll(),
  'notices.choices': (api) => api.notices.choices(),
  'notices.disable': (api) => api.notices.disable({ on: false }),
  'notices.allowEmail': (api) => api.notices.allowEmail({ on: true }),
  'notices.choose': (api) => api.notices.choose({ key: 'message.received', channel: 'mail', on: true }),
}
const ofOthers: Record<string, (api: Messages) => unknown> = {
  'notices.open': (api) => api.notices.open(notice),
  'notices.read': (api) => api.notices.read(notice),
  'notices.remove': (api) => api.notices.remove(notice),
}

test('every procedure is asked by everybody, and each is in this list', async () => {
  const { expectRights, student, otherStudent } = await s.t.everybody(s.course)
  await s.t.make.notification({ ...notice, notifiable_id: s.ann.id })
  for (const call of [...Object.values(inside), ...Object.values(people), ...Object.values(ofOthers)]) await expectRights((api) => call(api.messages), everyone(404))
  for (const call of [...Object.values(own), ...Object.values(always)]) await expectRights((api) => call(api.messages), everyone('ok'))
  const asked = [inside, people, own, always, ofOthers].flatMap((group) => Object.keys(group))
  expect(asked.toSorted()).toEqual(Object.keys(messagesRouter._def.procedures).toSorted())
  expect([await s.count('messages'), await s.count('message_deletions')]).toEqual([1, 0])
  expect([student.id, otherStudent.id]).not.toContain(s.ann.id)
})

test('an outsider sees nothing of it in lists, search and numbers, and their own conversation is no way in', async () => {
  const { t, course, as } = s
  const both = await t.make.administrator()
  await t.make.enrolment({ course_id: course.id, user_id: both.id, role: 'teacher' })
  const { guest: _, group, otherGroup, expectRights, ...others } = await t.everybody(course)
  for (const outsider of [both, s.teacher, ...(Object.values(others) as User[])]) {
    await s.open(outsider)
    const notes = await s.chat(outsider, outsider)
    await as(outsider).deleteMessages({ conversationId: notes, messageIds: [messageId] })
    const seen = [
      await as(outsider).list(),
      await as(outsider).search({ text: 'marmalade' }),
      await as(outsider).unread(),
      await s.read(outsider, notes),
      await t.notices(outsider),
      await as(outsider).notices.list({ unreadOnly: false, page: 1 }),
    ]
    expect(JSON.stringify(seen)).not.toContain('marmalade')
    expect(seen[2]).toBe(0)
  }
  expect(await s.count('message_deletions')).toBe(0)
})

test('both members read it, also when the other one has left or their account is shut', async () => {
  for (const one of [s.ann, s.ben]) expect(await s.texts(one, conversationId)).toEqual([secret])
  await s.t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', s.ann.id).execute()
  await s.t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', s.ann.id).execute()
  expect(await s.texts(s.ben, conversationId)).toEqual([secret])
  await expect(s.read(await s.t.make.administrator(), conversationId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('the text is in no log, no notice, no job and no email', async () => {
  const { t } = s
  const tables = await Promise.all([t.db.selectFrom('audit_events').selectAll().execute(), t.db.selectFrom('notifications').selectAll().execute()])
  const { sql } = await import('kysely')
  const jobs = await sql`select data from pgboss.job`.execute(t.db)
  expect(jobs.rows.length).toBeGreaterThan(0)
  await sql`update pgboss.job set start_after = now() - interval '1 second' where state = 'created'`.execute(t.db)
  await t.jobs.all()
  const mails = await t.mails()
  expect(mails).toMatchObject([{ to: s.ben.email, subject: 'Ann Archer sent you a message' }])
  expect(JSON.stringify([tables, jobs.rows, mails])).not.toContain('marmalade')
})

test('turned off, all of it is gone, and the bell stays', async () => {
  const { expectRights } = await s.t.everybody(s.course)
  await s.setting('messaging_enabled', false)
  for (const call of Object.values({ ...inside, ...people, ...own })) await expectRights((api) => call(api.messages), everyone(404))
  for (const call of Object.values(inside)) await expect(call(s.as(s.ben))).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await s.as(s.ben).unread()).toBeNull()
  expect(await s.as(s.ben).notices.latest()).toEqual([])
  expect(await s.count('messages')).toBe(1)
})
