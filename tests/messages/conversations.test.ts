import { beforeEach, expect, test } from 'vitest'
import { bulkMessage } from '../../server/core/notify.ts'
import { longestMessage } from '../../shared/messages.ts'
import { makeScene, queries, refused, type Scene, type User, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

test('a student finds a classmate and they talk', async () => {
  const { ann, ben, as } = s
  expect((await as(ann).search({ text: 'ben b' })).people).toEqual([{ id: ben.id, name: 'Ben Baker', picture: null }])
  const conversationId = await s.chat(ann, ben)
  expect(await s.read(ann, conversationId)).toMatchObject({ type: 'private', name: 'Ben Baker', messages: [], canSend: true, person: { id: ben.id, profile: true, relation: 'none' } })
  expect(await wrong(as(ann).send({ conversationId, body: '  \n ' }))).toEqual({ body: 'Write a message.' })
  expect(await wrong(as(ann).send({ conversationId, body: 'a'.repeat(longestMessage + 1) }))).toEqual({ body: 'Write at most 4096 characters.' })
  await as(ann).send({ conversationId, body: '  <b>Hello</b>\nBen ' })
  expect(await s.texts(ben, conversationId)).toEqual(['<b>Hello</b>\nBen'])

  expect([await as(ann).unread(), await as(ben).unread()]).toEqual([0, 1])
  expect(await s.list(ben)).toMatchObject([{ id: conversationId, name: 'Ann Archer', unread: 1, last: { text: '<b>Hello</b>\nBen' } }])
  expect(await s.list(ann)).toMatchObject([{ name: 'Ben Baker', unread: 0, last: { text: 'You: <b>Hello</b>\nBen' } }])
  await s.see(ben, conversationId)
  expect(await as(ben).unread()).toBe(0)
  // The other one opens the same conversation.
  expect(await s.say(ben, ann, 'Hi Ann')).toBe(conversationId)
  expect((await s.read(ann, conversationId)).messages).toMatchObject([
    { mine: true, sender: 'Ann Archer' },
    { mine: false, sender: 'Ben Baker', body: 'Hi Ann' },
  ])
})

test('an empty conversation does not show to anybody', async () => {
  await s.chat(s.ann, s.ben)
  for (const one of [s.ann, s.ben]) expect((await s.open(one)).map((chat) => chat.type)).toEqual(['self'])
})

test('two people who start at the same moment share one conversation, and every message stays', async () => {
  const { ann, ben } = s
  const ids = await Promise.all([s.say(ann, ben, 'One'), s.say(ben, ann, 'Two'), s.say(ann, ben, 'Three')])
  expect(new Set(ids).size).toBe(1)
  expect((await s.texts(ann, ids[0])).toSorted()).toEqual(['One', 'Three', 'Two'])
  expect(await s.list(ben)).toMatchObject([{ last: { text: expect.stringContaining((await s.texts(ben, ids[0])).at(-1) as string) } }])
})

test('the list shows the newest first, with the same number of questions for any length', async () => {
  const { t, ann, ben, course } = s
  /** Each with a picture, because that asks for a right. */
  const picture = async (user: User) =>
    t.db
      .updateTable('users')
      .set({ avatar_file_id: (await t.make.file({ attachable_type: 'user', attachable_id: user.id, collection: 'avatar' })).id })
      .where('id', '=', user.id)
      .execute()
  await picture(ben)
  await t.at('2026-03-02 09:00')
  await s.say(ben, ann, 'From Ben')
  await s.open(ann)
  const few = await queries(() => s.list(ann))
  for (const n of [1, 2, 3, 4]) {
    await t.at(`2026-03-02 09:0${n}`)
    const person = await t.make.student(course)
    await picture(person)
    await s.say(person, ann, `From person ${n}`)
  }
  // The first question of a new minute also notes that she is there.
  await s.list(ann)
  expect(await queries(() => s.list(ann))).toBe(few)
  const list = await s.list(ann)
  expect(list.filter((chat) => chat.picture).length).toBe(5)
  // One's own notes have no message yet, so they stand last.
  expect(list.map((chat) => chat.last?.text)).toEqual(['From person 4', 'From person 3', 'From person 2', 'From person 1', 'From Ben', undefined])
  expect(list.map((chat) => chat.unread)).toEqual([1, 1, 1, 1, 1, 0])
  expect(await s.as(ann).unread()).toBe(5)
})

test('everyone has notes to themselves, made once', async () => {
  const { ann, as } = s
  expect((await as(ann).list()).incomplete).toBe(true)
  await Promise.all([as(ann).complete(), as(ann).complete()])
  expect(await as(ann).list()).toMatchObject({ incomplete: false, conversations: [{ type: 'self', name: 'Ann Archer (you)', starred: true, last: null }] })
  const notes = await s.say(ann, ann, 'Buy a pencil')
  expect(await s.texts(ann, notes)).toEqual(['Buy a pencil'])
  expect((await s.list(ann))[0]?.last?.text).toBe('Buy a pencil')
  expect(await as(ann).unread()).toBe(0)
  // Emptied, they are still there and still on top.
  await as(ann).clear({ conversationId: notes })
  expect(await s.list(ann)).toMatchObject([{ id: notes, starred: true, last: null }])
})

test('a long conversation loads in steps, with the same number of questions', async () => {
  const { t, ann, ben } = s
  const id = await s.chat(ann, ben)
  for (let n = 1; n <= 55; n++) await t.make.message({ conversation_id: id, sender_id: ben.id, body: `Line ${n}.` })
  let count = 50
  const ask = async () => void (await s.read(ann, id, count))
  const few = await queries(ask)
  expect(await s.read(ann, id)).toMatchObject({ hasOlder: true })
  expect((await s.texts(ann, id)).filter((_, at) => at === 0 || at === 49)).toEqual(['Line 6.', 'Line 55.'])
  count = 100
  expect(await queries(ask)).toBe(few)
  expect((await s.texts(ann, id, 100))[0]).toBe('Line 1.')
  expect(await s.read(ann, id, 100)).toMatchObject({ hasOlder: false })
})

test('deleting is only for the person who deletes', async () => {
  const { ann, ben, as } = s
  const id = await s.say(ann, ben, 'First line')
  await s.say(ben, ann, 'Second line')
  const [first] = (await s.read(ann, id)).messages
  await as(ann).deleteMessages({ conversationId: id, messageIds: [first?.id ?? 0] })
  await as(ann).deleteMessages({ conversationId: id, messageIds: [first?.id ?? 0] })
  expect([await s.texts(ann, id), await s.texts(ben, id)]).toEqual([['Second line'], ['First line', 'Second line']])
  expect((await as(ann).search({ text: 'line' })).messages.map((message) => message.text)).toEqual(['Second line'])

  await as(ann).star({ conversationId: id, on: true })
  await as(ann).clear({ conversationId: id })
  expect((await s.open(ann)).map((chat) => chat.type)).toEqual(['self'])
  expect(await as(ann).unread()).toBe(0)
  // A new message brings it back without the old ones.
  await s.say(ben, ann, 'Third line')
  expect(await s.texts(ann, id)).toEqual(['Third line'])
  expect((await s.list(ann)).find((chat) => chat.id === id)).toMatchObject({ starred: false, unread: 1 })
  expect(await s.count('messages')).toBe(3)
})

test('starring and muting are only for oneself', async () => {
  const { ann, ben, as } = s
  const conversationId = await s.say(ben, ann, 'Hey')
  await as(ann).star({ conversationId, on: true })
  await as(ann).mute({ conversationId, on: true })
  await s.say(ben, ann, 'Are you there?')
  expect(await s.list(ann)).toMatchObject([{ starred: true, muted: true, unread: 2 }])
  expect(await as(ann).unread()).toBe(0)
  expect(await s.read(ben, conversationId)).toMatchObject({ starred: false, muted: false })
  await as(ann).mute({ conversationId, on: false })
  expect(await as(ann).unread()).toBe(1)
})

test('what was read stays read, also when an older page still says less', async () => {
  const { ann, ben, as } = s
  const conversationId = await s.say(ben, ann, 'One')
  await s.say(ben, ann, 'Two')
  const [one, two] = (await s.read(ann, conversationId)).messages.map((message) => message.id)
  await as(ann).read({ conversationId, messageId: two ?? 0 })
  await as(ann).read({ conversationId, messageId: one ?? 0 })
  expect(await s.read(ann, conversationId)).toMatchObject({ unread: null })
  // A message of another conversation is no place in this one.
  await refused(as(ann).read({ conversationId: await s.chat(ann, ann), messageId: two ?? 0 }), 404)
})

test('sending is limited', async () => {
  const conversationId = await s.chat(s.ann, s.ben)
  for (let n = 1; n <= 30; n++) await s.as(s.ann).send({ conversationId, body: `Message ${n}` })
  expect(await wrong(s.as(s.ann).send({ conversationId, body: 'One too many' }))).toEqual({
    body: 'You are sending messages very quickly. Wait a minute and try again.',
  })
  expect(await s.count('messages')).toBe(30)
  await s.say(s.ben, s.ann, 'Slow down')
})

test('search finds messages of the own conversations by a part, with the words around it', async () => {
  const { ann, ben, as } = s
  const id = await s.say(ben, ann, `${'far away '.repeat(20)}the 100% Comet ${'and more '.repeat(20)}`)
  const { messages, people } = await as(ann).search({ text: '100% comet' })
  expect(messages).toEqual([{ id: expect.any(Number), conversationId: id, sender: 'Ben Baker', text: expect.stringMatching(/^\.\.\..{40}100% Comet.{40}\.\.\.$/) }])
  expect(people).toEqual([])
  // Here % is an ordinary character.
  expect((await as(ann).search({ text: 'far%more' })).messages).toEqual([])
  await expect(as(ann).search({ text: ' ' })).rejects.toThrow()
})

test('the conversation of a group is for its members while the group may talk', async () => {
  const { t, ann, ben, teacher, as } = s
  const group = await s.team([ann, ben])
  const conversationId = (await s.open(ann)).find((chat) => chat.type === 'group')?.id ?? 0
  await as(ann).send({ conversationId, body: 'Team talk' })
  // Somebody who never opened the list has the number at the icon at once.
  expect(await as(ben).unread()).toBe(1)
  expect((await s.open(ben)).find((chat) => chat.id === conversationId)).toMatchObject({ name: 'Red team', unread: 1, last: { text: 'Ann Archer: Team talk' } })
  expect(await s.read(ben, conversationId)).toMatchObject({ people: 2, person: null, canSend: true })
  await refused(s.read(teacher, conversationId), 404)

  // Somebody who joins later starts with nothing unread, and hears what comes next.
  const carl = await t.make.student(s.course)
  await t.make.groupMember({ group_id: group.id, user_id: carl.id })
  await s.open(carl)
  expect(await as(carl).unread()).toBe(0)
  expect(await s.texts(carl, conversationId)).toEqual(['Team talk'])
  await as(ann).send({ conversationId, body: 'Welcome' })
  expect((await s.list(carl)).find((chat) => chat.id === conversationId)?.unread).toBe(1)
  expect((await s.list(ben)).find((chat) => chat.id === conversationId)?.unread).toBe(2)

  // Leaving the group or the course ends it at once.
  await t.db.deleteFrom('group_members').where('user_id', '=', ben.id).execute()
  await t.db.updateTable('enrolments').set({ status: 'suspended' }).where('user_id', '=', carl.id).execute()
  for (const one of [ben, carl]) {
    await refused(s.read(one, conversationId), 404)
    await refused(as(one).send({ conversationId, body: 'Still here' }), 404)
    expect([(await s.list(one)).filter((chat) => chat.type === 'group'), await as(one).unread()]).toEqual([[], 0])
    expect((await as(one).search({ text: 'Team talk' })).messages).toEqual([])
  }
  await t.db.updateTable('groups').set({ messaging: false }).where('id', '=', group.id).execute()
  await refused(s.read(ann, conversationId), 404)
})

test('a deleted group lets go of its conversation, which stays on record', async () => {
  const { t, ann, ben, as } = s
  const group = await s.team([ann, ben])
  const conversationId = (await s.open(ann)).find((chat) => chat.type === 'group')?.id ?? 0
  await as(ann).send({ conversationId, body: 'Team talk' })
  const { deleteGroup } = await import('../../server/core/groups.ts')
  expect(await deleteGroup(await t.ctxOf(s.teacher), group)).toBe(true)
  await refused(s.read(ann, conversationId), 404)
  expect(await s.count('messages')).toBe(1)
})

test('the groups of the list cost nothing once they are there', async () => {
  const { ann } = s
  await s.team([ann], 'One')
  await s.open(ann)
  const few = await queries(() => s.list(ann))
  await s.team([ann], 'Two')
  await s.team([ann], 'Three')
  await s.open(ann)
  expect(await queries(() => s.list(ann))).toBe(few)
  expect((await s.list(ann)).filter((chat) => chat.type === 'group').length).toBe(3)
})

test('staff write to several people at once, each in their own conversation', async () => {
  const { t, course, ann, ben, teacher, as } = s
  const before = await s.say(teacher, ann, 'Hello Ann')
  await as(ben).block({ userId: teacher.id })
  expect(await bulkMessage(await t.ctxOf(teacher), course, [ann.id, ben.id, teacher.id], ' Bring a pen. ')).toBe(2)
  expect(await s.texts(ann, before)).toEqual(['Hello Ann', 'Bring a pen.'])
  expect((await s.list(ben)).filter((chat) => chat.type === 'private')).toMatchObject([{ name: 'Tess Teacher', unread: 1 }])
  expect(await as(teacher).unread()).toBe(0)
  await t.db.updateTable('users').set({ email_notifications: true }).execute()
  await t.jobs.all()
  expect(await t.mails()).toEqual([])
})
