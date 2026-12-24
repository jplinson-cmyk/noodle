import { sql } from 'kysely'
import { beforeEach, expect, test } from 'vitest'
import { inTransaction } from '../../server/core/context.ts'
import { defineModule } from '../../server/core/module.ts'
import * as notices from '../../server/core/notify.ts'
import { preferences } from '../../server/core/preferences.ts'
import { settings } from '../../server/core/settings.ts'
import { makeScene, type Scene } from '../course/scene.ts'
import { setModules } from '../grades/scene.ts'
import type { Row } from '../kit/index.ts'

let s: Scene
/** Who still gets a "slow" notice when the worker comes to it. */
let stillThere: number[]
let words: string
const trial = defineModule({
  name: 'trial',
  notices: [
    { key: 'trial.both', group: 'Trial', label: 'Both' },
    { key: 'trial.bell', group: 'Trial', label: 'Only the bell', mail: null },
    { key: 'trial.staff', group: 'Trial', label: 'For staff', mail: false, staff: true },
    { key: 'trial.slow', group: 'Trial', label: 'Asks again', still: async (_, ids) => ids.filter((id) => stillThere.includes(id)) },
    { key: 'trial.words', group: 'Trial', label: 'Words of today', letter: async (_, userId, data) => ({ subject: `${words} for ${userId}`, markdown: `**${data.text}**` }) },
  ],
})
beforeEach(async () => {
  setModules(trial)
  s = await makeScene()
  stillThere = [s.student.id, s.teacher.id]
  words = 'Old'
})
const send = (type: string, users: number | number[] = s.student.id, more: Partial<notices.Notice> = {}) =>
  notices.notify(s.as(s.teacher), users, { type, title: 'Something happened', url: '/home', ...more })
const titles = async (user = s.student) => (await s.t.notices(user)).map((one) => one.title)
const mails = async () => {
  await s.t.jobs.all()
  return s.t.mails()
}
const prefer = (name: string, value: unknown, user = s.student) => preferences.set(s.as(user), user.id, name, value)

test('the bell rings at once, and the email comes from the worker and says how to stop it', async () => {
  await send('trial.both', [s.student.id, s.student.id], { body: 'A second line', mail: { subject: 'News', lines: ['One.', 'Two.'], button: 'Look' } })
  expect(await s.t.notices(s.student)).toMatchObject([{ type: 'trial.both', title: 'Something happened', body: 'A second line', url: '/home' }])
  expect(await s.t.mails()).toEqual([])
  const [mail, ...others] = await mails()
  expect(others).toEqual([])
  expect(mail).toMatchObject({ to: s.student.email, subject: 'News' })
  for (const part of ['One.', 'Two.', 'Look', '/home', '/preferences/notifications']) expect(mail?.text).toContain(part)
})

test('nothing is told about a change that is taken back', async () => {
  const work = inTransaction(s.as(s.teacher), async (ctx) => {
    await notices.notify(ctx, s.student.id, { type: 'trial.both', title: 'Never happened', url: '/home' })
    throw new Error('No.')
  })
  await expect(work).rejects.toThrow('No.')
  expect([await titles(), await mails()]).toEqual([[], []])
})

test('people choose per kind and channel, and can stop everything or only emails', async () => {
  await prefer('notify.trial.both.web', false)
  await send('trial.both')
  expect([await titles(), (await mails()).length]).toEqual([[], 1])

  await prefer('notify.trial.both.web', true)
  await prefer('notify.trial.both.mail', false)
  await send('trial.both')
  expect([(await titles()).length, (await mails()).length]).toEqual([1, 1])

  await prefer('notify.trial.both.mail', true)
  await notices.chooseEmail(s.as(s.student), false)
  await send('trial.both')
  expect([(await titles()).length, (await mails()).length]).toEqual([2, 1])

  await notices.chooseEmail(s.as(s.student), true)
  await notices.disableNotices(s.as(s.student), true)
  await send('trial.both')
  expect([(await titles()).length, (await mails()).length]).toEqual([2, 1])

  // The site itself: nobody can choose about it.
  await send('account.something')
  expect([(await titles()).length, (await mails()).length]).toEqual([3, 2])
})

test('a kind can be off from the start or have one channel only', async () => {
  await send('trial.bell', [s.student.id, s.teacher.id])
  await send('trial.staff', s.teacher.id)
  await send('trial.both', s.student.id, { only: 'mail' })
  expect([await titles(), (await titles(s.teacher)).length, (await mails()).length]).toEqual([['Something happened'], 2, 1])
  await prefer('notify.trial.staff.mail', true, s.teacher)
  await send('trial.staff', s.teacher.id, { only: 'mail' })
  expect([(await titles(s.teacher)).length, (await mails()).length]).toEqual([2, 2])
})

test('suspended and erased people get nothing', async () => {
  const people = [await s.make.user({ suspended_at: new Date() }), await s.make.user({ erased_at: new Date() })]
  await send(
    'account.something',
    people.map((user) => user.id),
  )
  await send('trial.both')
  await s.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', s.student.id).execute()
  expect(await mails()).toEqual([])
  for (const user of people) expect(await titles(user)).toEqual([])
})

test('a kind that asks again tells only those it is still true for', async () => {
  await send('trial.slow', [s.student.id, s.teacher.id])
  expect(await titles()).toEqual([])
  stillThere = [s.teacher.id]
  expect((await mails()).map((mail) => mail.to)).toEqual([s.teacher.email])
  expect([await titles(), await titles(s.teacher)]).toEqual([[], ['Something happened']])
})

test('a notice can wait, and so can only its email', async () => {
  const [soon, later] = [1, 2].map((hours) => new Date(Math.floor(Date.now() / 1000 + hours * 3600) * 1000))
  await send('trial.both', s.student.id, { at: later })
  await send('trial.both', s.teacher.id, { mailAt: soon })
  expect([(await mails()).length, (await titles()).length, (await titles(s.teacher)).length]).toEqual([0, 0, 1])
  const waiting = () => sql<{ at: Date }>`select start_after as at from pgboss.job where state = 'created' order by 1`.execute(s.db)
  expect((await waiting()).rows.map((row) => row.at)).toEqual([soon, later])
  // The hours go by.
  await sql`update pgboss.job set start_after = now() - interval '1 second' where state = 'created'`.execute(s.db)
  expect([(await mails()).length, (await titles()).length, (await titles(s.teacher)).length]).toEqual([2, 1, 1])
})

test('with a key somebody is told once, also after they removed the notice and when two jobs run at once', async () => {
  const due = () => send('trial.both', [s.student.id, s.teacher.id], { once: 'due 7' })
  await Promise.all([due(), due()])
  const [notice] = await notices.latestNotices(s.as(s.student))
  await notices.removeNotice(s.as(s.student), notice?.id ?? '')
  await due()
  expect([await titles(), (await titles(s.teacher)).length, (await mails()).length]).toEqual([[], 1, 2])
  await send('trial.both', s.student.id, { once: 'due 8' })
  expect(await titles()).toEqual(['Something happened'])
})

test('the words of an email can be those of the moment it goes out', async () => {
  await send('trial.words', s.student.id, { data: { text: 'bold' } })
  words = 'New'
  const [mail] = await mails()
  expect(mail?.subject).toBe(`New for ${s.student.id}`)
  expect(mail?.html).toContain('<strong>bold</strong>')
})

test('the bell counts, opens, marks and removes, for its owner only', async () => {
  for (const url of ['/courses/1', '/courses/2', '/courses/3']) await send('trial.both', s.student.id, { url })
  await send('trial.both', s.teacher.id)
  const ctx = () => s.as(s.student)
  const [first, second] = await notices.latestNotices(ctx(), 2)
  if (!first || !second) throw new Error('no notices')
  expect([await notices.unreadNotices(ctx()), first.read]).toEqual([3, false])
  expect(await notices.openNotice(ctx(), first.id)).toMatch(/^\/courses\/\d$/)
  expect(await notices.listNotices(ctx(), { unreadOnly: true })).toMatchObject({ total: 2, hasUnread: true })
  expect(await notices.listNotices(ctx())).toMatchObject({ total: 3 })
  expect((await notices.listNotices(ctx(), { page: 2 })).rows).toEqual([])

  for (const id of ['nonsense', crypto.randomUUID(), (await notices.latestNotices(s.as(s.teacher)))[0]?.id ?? '']) {
    for (const change of [notices.openNotice, notices.markRead, notices.removeNotice]) await expect(change(ctx(), id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  }
  await notices.removeNotice(ctx(), second.id)
  await notices.markAllRead(ctx())
  expect([await notices.unreadNotices(ctx()), await notices.unreadNotices(s.as(s.teacher))]).toEqual([0, 1])
  expect(await notices.listNotices(ctx())).toMatchObject({ total: 2, hasUnread: false })
})

test.each([
  ['/courses/3?tab=grades#top', '/courses/3?tab=grades#top'],
  ['//evil.example/x', null],
  ['/\\evil.example/x', null],
  ['https://evil.example/x', null],
  ['javascript:alert(1)', null],
  ['http://localhost.evil.example/x', null],
  [undefined, null],
])('a stored address %s opens as %s', async (url, expected) => {
  const { id } = await s.make.notification({ notifiable_id: s.student.id, data: JSON.stringify({ title: 'Old', url }) })
  expect(await notices.openNotice(s.as(s.student), id)).toBe(expected)
})

test('the preferences show staff more, and take only what exists', async () => {
  const labels = async (user: Row<'users'>) => (await notices.noticeChoices(s.as(user))).groups.find((group) => group.name === 'Trial')?.types.map((type) => type.label)
  expect(await labels(s.student)).not.toContain('For staff')
  for (const user of [s.teacher, await s.make.manager()]) expect(await labels(user)).toContain('For staff')

  await notices.chooseNotice(s.as(s.student), 'trial.both', 'mail', false)
  const { disabled, email, groups } = await notices.noticeChoices(s.as(s.student))
  expect({ disabled, email }).toEqual({ disabled: false, email: true })
  expect(groups.at(-1)?.types.slice(0, 2)).toEqual([
    { key: 'trial.both', label: 'Both', web: true, mail: false },
    { key: 'trial.bell', label: 'Only the bell', web: true, mail: null },
  ])
  await expect(notices.chooseNotice(s.as(s.student), 'trial.bell', 'mail', true)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(notices.chooseNotice(s.as(s.student), 'nonsense', 'web', true)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('a message to several people goes as a notice while nobody handles messages, and else as a message', async () => {
  const gone = await s.make.student(s.course, { suspended_at: new Date() })
  const people = [s.student.id, s.teacher.id, gone.id]
  expect(await notices.bulkMessage(s.as(s.teacher), s.course, people, ' Bring a pen.\n\nAnd paper. ')).toBe(1)
  expect((await s.t.notices(s.student))[0]).toMatchObject({ type: 'course.note', title: `${s.teacher.name}: ${s.course.title}`, url: `/courses/${s.course.id}` })
  const [mail] = await mails()
  expect(mail?.subject).toBe(`Message about ${s.course.title}`)
  expect(mail?.text).toContain(`${s.teacher.name} wrote:\n\nBring a pen.\n\nAnd paper.`)
  await expect(notices.bulkMessage(s.as(s.teacher), s.course, people, 'x'.repeat(4001))).rejects.toThrow()

  const sent: number[][] = []
  notices.sendMessagesWith(async (_, ids) => void sent.push(ids))
  await notices.bulkMessage(s.as(s.teacher), s.course, people, 'Hello')
  expect(sent).toEqual([[s.student.id]])
  await settings.change(s.as(await s.make.administrator()), { messaging_enabled: false })
  await notices.bulkMessage(s.as(s.teacher), s.course, people, 'Hello')
  expect([sent.length, (await titles()).length]).toEqual([1, 2])
})
