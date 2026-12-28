import { beforeEach, expect, test } from 'vitest'
import { makeScene, refused, type Scene, type User, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const no = { body: 'You cannot send messages to this person.' }
const mayWrite = async (from: User, to: User) => (await s.read(from, await s.chat(from, to))).canSend

test('privacy choices decide who may write, but never stop a teacher or site staff', async () => {
  const { t, ann, ben, teacher, as } = s
  await s.prefer(ben, { privacy: 'contacts' })
  const conversationId = await s.chat(ann, ben)
  expect(await s.read(ann, conversationId)).toMatchObject({ canSend: false, person: { needsContact: true, relation: 'none', blocked: false } })
  expect(await wrong(as(ann).send({ conversationId, body: 'Sneaky' }))).toEqual(no)
  expect(await s.count('messages')).toBe(0)
  for (const one of [teacher, await t.make.assistant(s.course), await t.make.manager()]) await s.say(one, ben, 'See me after class')
  // Ben may still write to Ann, who chose nothing.
  await s.say(ben, ann)
})

test('without a course together, a contact is needed', async () => {
  const { t, ann, ben } = s
  await s.say(ann, ben)
  expect(await mayWrite(ann, ben)).toBe(true)
  await t.db.updateTable('courses').set({ is_published: false }).execute()
  expect(await mayWrite(ann, ben)).toBe(false)
  await t.make.contact({ user_id: ben.id, contact_id: ann.id, accepted_at: null })
  expect(await mayWrite(ann, ben)).toBe(false)
  await s.as(ann).acceptContact({ userId: ben.id })
  expect(await mayWrite(ann, ben)).toBe(true)
  // Nobody writes to an account that is shut.
  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', ben.id).execute()
  expect(await mayWrite(ann, ben)).toBe(false)
  expect((await s.texts(ann, await s.chat(ann, ben))).length).toBe(1)
})

test('a contact request is asked, accepted and ended', async () => {
  const { t, ann, ben, as } = s
  await s.prefer(ben, { privacy: 'contacts' })
  await as(ann).addContact({ userId: ben.id })
  await as(ann).addContact({ userId: ben.id })
  expect(await t.notices(ben)).toEqual([
    expect.objectContaining({ type: 'message.contact_request', title: 'Ann Archer wants to add you as a contact', url: '/messages?view=requests' }),
  ])
  expect(await s.read(ann, await s.chat(ann, ben))).toMatchObject({ canSend: false, person: { relation: 'sent' } })
  expect(await as(ben).list()).toMatchObject({ requests: 1 })
  expect(await s.read(ben, await s.chat(ben, ann))).toMatchObject({ person: { relation: 'received' } })

  // Nobody else can answer it, not even who asked.
  for (const one of [ann, await t.make.student(s.course)]) await refused(as(one).acceptContact({ userId: one === ann ? ben.id : ann.id }), 404)
  expect(await s.names(as(ben).requests())).toEqual(['Ann Archer'])
  await as(ben).acceptContact({ userId: ann.id })
  expect([await s.names(as(ben).requests()), await s.names(as(ben).contacts()), await s.names(as(ann).contacts())]).toEqual([[], ['Ann Archer'], ['Ben Baker']])
  expect(await mayWrite(ann, ben)).toBe(true)

  await as(ben).removeContact({ userId: ann.id })
  expect([await s.names(as(ann).contacts()), await mayWrite(ann, ben)]).toEqual([[], false])
})

test('a request can be declined, and asking who already asked makes both contacts', async () => {
  const { t, ann, ben, as } = s
  await as(ann).addContact({ userId: ben.id })
  await as(ben).removeContact({ userId: ann.id })
  expect([await s.count('contacts'), await s.names(as(ben).requests())]).toEqual([0, []])
  await as(ann).addContact({ userId: ben.id })
  await as(ben).addContact({ userId: ann.id })
  expect(await s.names(as(ann).contacts())).toEqual(['Ben Baker'])
  // Oneself is no contact.
  await as(ann).addContact({ userId: ann.id })
  expect([await s.count('contacts'), (await t.notices(ann)).length]).toEqual([1, 0])
})

test('two people who ask each other at the same moment both see the same, and one answer settles it', async () => {
  const { t, ann, ben, as } = s
  for (const [one, other] of [
    [ann, ben],
    [ben, ann],
  ] as const)
    await t.make.contact({ user_id: one.id, contact_id: other.id, accepted_at: null })
  const relation = async (one: User, other: User) => (await s.read(one, await s.chat(one, other))).person?.relation
  expect([await relation(ann, ben), await relation(ben, ann)]).toEqual(['sent', 'received'])
  await as(ben).acceptContact({ userId: ann.id })
  expect([await relation(ann, ben), await relation(ben, ann)]).toEqual(['contact', 'contact'])
  expect([await s.names(as(ann).requests()), await s.names(as(ben).requests()), await s.names(as(ann).contacts())]).toEqual([[], [], ['Ben Baker']])
})

test('a blocked person cannot write and is not told', async () => {
  const { t, ann, ben, as } = s
  await as(ann).addContact({ userId: ben.id })
  await as(ben).acceptContact({ userId: ann.id })
  const conversationId = await s.say(ann, ben, 'Hi')
  await as(ben).block({ userId: ann.id })
  await as(ben).block({ userId: ann.id })
  expect(await s.read(ben, conversationId)).toMatchObject({ canSend: false, person: { blocked: true, relation: 'none' } })
  expect(await wrong(as(ben).send({ conversationId, body: 'x' }))).toEqual(no)

  // A contact would not help, so the page does not offer one. Nothing in the answer says why.
  const seen = await s.read(ann, conversationId)
  expect(seen).toMatchObject({ canSend: false, person: { blocked: false, needsContact: false, relation: 'none' } })
  expect(await wrong(as(ann).send({ conversationId, body: 'Hello?' }))).toEqual(no)
  await t.db.deleteFrom('notifications').execute()
  await as(ann).addContact({ userId: ben.id })
  expect(await s.read(ann, conversationId)).toMatchObject({ person: { relation: 'sent' } })
  expect([await s.names(as(ben).requests()), (await as(ben).list()).requests, await t.notices(ben)]).toEqual([[], 0, []])

  expect((await as(ben).preferences()).blocked).toMatchObject([{ id: ann.id, name: 'Ann Archer' }])
  await as(ben).unblock({ userId: ann.id })
  await refused(as(ben).unblock({ userId: ann.id }), 404)
  expect((await as(ben).preferences()).blocked).toEqual([])
  expect(await mayWrite(ann, ben)).toBe(true)
  await refused(as(ann).block({ userId: ann.id }), 403)
})

test('preferences are saved and checked', async () => {
  const { ann, ben } = s
  expect((await s.as(ann).preferences()).values).toEqual({ privacy: 'courses', enter: true })
  expect(await wrong(s.prefer(ann, { privacy: 'everyone' as 'courses' }))).toEqual({ privacy: 'Choose who can write to you.' })
  await s.prefer(ann, { privacy: 'contacts', enter: false })
  expect((await s.as(ann).preferences()).values).toEqual({ privacy: 'contacts', enter: false })
  expect((await s.read(ann, await s.chat(ann, ben))).enterSends).toBe(false)
  expect((await s.read(ben, await s.chat(ben, ann))).enterSends).toBe(true)
})

test('a person asked for by number gives the same answer as nobody', async () => {
  const { t, ann, as } = s
  const stranger = await t.make.user({ name: 'Zebulon Quist' })
  for (const userId of [stranger.id, 999_999]) {
    for (const action of ['write', 'addContact', 'removeContact', 'block', 'acceptContact', 'unblock'] as const) await refused(as(ann)[action]({ userId }), 404)
  }
  expect((await as(ann).search({ text: 'Zebulon' })).people).toEqual([])
  expect([await s.count('conversations'), await s.count('contacts')]).toEqual([0, 0])
  // Site staff find everybody. Who was written to knows them from then on.
  const manager = await t.make.manager({ name: 'Mia Manager' })
  expect((await as(manager).search({ text: 'Zebulon' })).people).toMatchObject([{ id: stranger.id }])
  await refused(as(stranger).write({ userId: manager.id }), 404)
  const conversationId = await s.say(manager, stranger, 'Welcome')
  expect(await s.chat(stranger, manager)).toBe(conversationId)
})

test('students who may not see participants find nobody, but can answer their teacher', async () => {
  const { ann, ben, teacher, as } = s
  await s.setting('students_see_participants', false)
  expect((await as(ann).search({ text: 'e' })).people).toEqual([])
  await refused(as(ann).write({ userId: ben.id }), 404)
  // The teacher still finds them, and can be answered.
  expect((await as(teacher).search({ text: 'ben' })).people).toMatchObject([{ name: 'Ben Baker' }])
  const conversationId = await s.say(teacher, ann)
  await as(ann).send({ conversationId, body: 'Yes' })
})

test('search leaves out oneself and accounts that are shut, and finds a contact from elsewhere', async () => {
  const { t, ann, course, as } = s
  await t.make.student(course, { name: 'Alba Archer', suspended_at: new Date() })
  await t.make.student(course, { name: 'Alec Archer' })
  const friend = await t.make.user({ name: 'Aida Archer' })
  await t.make.user({ name: 'Axel Archer' })
  await t.make.contact({ user_id: friend.id, contact_id: ann.id })
  expect(
    await s.names(
      as(ann)
        .search({ text: 'archer' })
        .then(({ people }) => people),
    ),
  ).toEqual(['Aida Archer', 'Alec Archer'])
  // A picture that the browser would not get is not named.
  await t.db
    .updateTable('users')
    .set({ avatar_file_id: (await t.make.file({ attachable_type: 'user', attachable_id: friend.id, collection: 'avatar' })).id })
    .where('id', '=', friend.id)
    .execute()
  expect((await as(ann).contacts())[0]).toEqual({ id: friend.id, name: 'Aida Archer', picture: null })
})
