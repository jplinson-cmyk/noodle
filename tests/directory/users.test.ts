import { compare } from 'bcryptjs'
import { expect, test } from 'vitest'
import { settings } from '../../server/core/settings.ts'
import { usersRouter } from '../../server/modules/directory/users.ts'
import { type Kit, makeKit } from '../kit/index.ts'

const wrong = (field: string, message: string) => ({ cause: { fields: expect.objectContaining({ [field]: expect.stringContaining(message) }) } })
const forbidden = { code: 'FORBIDDEN' }
const gone = { code: 'NOT_FOUND' }
const long = { timeout: 60_000 }
const ago = (days: number) => new Date(Date.now() - days * 86_400_000)
const row = (t: Kit, id: number) => t.db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
const logged = (t: Kit, name: string) => t.db.selectFrom('audit_events').select(['subject_id', 'data']).where('name', '=', name).orderBy('id').execute()
const member = {
  name: 'New Person',
  email: 'new@school.test',
  role: 'member' as const,
  timezone: null,
  cohort_id: null,
  invite: true,
  password: '',
  must_change: true,
  custom: {},
}

test('the list filters and sorts', async () => {
  const t = await makeKit()
  const cohort = await t.make.cohort({ name: 'Year 9' })
  const admin = await t.make.administrator({ name: 'Zed Admin', email: 'zed@noodle.test', last_access_at: new Date() })
  await t.make.user({ name: 'Ann Early', email: 'ann_1@noodle.test', last_access_at: ago(100) })
  const bob = await t.make.user({ name: 'Bob Recent', email: 'bob@noodle.test', last_access_at: ago(1) })
  await t.make.user({ name: 'Cat Never', email: 'cat@noodle.test', email_verified_at: null })
  await t.make.user({ name: 'Former user', erased_at: new Date(), suspended_at: new Date() })
  await t.make.cohortMember({ cohort_id: cohort.id, user_id: bob.id })
  const names = async (filters: Record<string, unknown>) => (await t.as(admin).directory.users.list(filters)).people.map((one) => one.name)

  expect(await names({})).toEqual(['Ann Early', 'Bob Recent', 'Cat Never', 'Zed Admin'])
  expect(await names({ sort: 'last_access_at' })).toEqual(['Ann Early', 'Bob Recent', 'Zed Admin', 'Cat Never'])
  expect(await names({ sort: 'last_access_at', dir: 'desc' })).toEqual(['Zed Admin', 'Bob Recent', 'Ann Early', 'Cat Never'])
  expect(await names({ away: '90' })).toEqual(['Ann Early'])
  expect(await names({ away: 'never' })).toEqual(['Cat Never'])
  expect(await names({ cohort: cohort.id })).toEqual(['Bob Recent'])
  expect(await names({ status: 'invited' })).toEqual(['Cat Never'])
  expect(await names({ status: 'suspended' })).toEqual([])
  expect(await names({ role: 'admin' })).toEqual(['Zed Admin'])
  expect(await names({ q: 'BOB' })).toEqual(['Bob Recent'])
  // A sign that means "any letter" to the database stands for itself.
  expect(await names({ q: '_' })).toEqual(['Ann Early'])
  // What somebody typed into the address does not reach the database.
  expect(await names({ sort: 'password', role: 'made-up', status: 'x', away: 'x', cohort: -1 })).toHaveLength(4)
  expect((await t.as(admin).directory.users.list({ q: 'bob' })).people).toEqual([
    { id: bob.id, name: 'Bob Recent', email: bob.email, site_role: 'member', last_access_at: bob.last_access_at, state: 'active', cohorts: ['Year 9'] },
  ])
  expect(await t.as(admin).directory.users.ids({ status: 'active' })).toHaveLength(3)
})

test('an administrator changes many people at once, but never themself', long, async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const ann = await t.make.user({ name: 'Ann' })
  const bob = await t.make.user({ name: 'Bob' })
  const cohort = await t.make.cohort({ name: 'Year 9' })
  const api = t.as(admin).directory.users
  const all = [ann.id, bob.id, admin.id]
  const left = ' 1 left out: you cannot do this to yourself or the last administrator.'

  await expect(api.changeMany({ people: [], action: 'suspend' })).rejects.toThrow('Tick at least one person first.')
  await expect(api.changeMany({ people: [999_999], action: 'suspend' })).rejects.toMatchObject(wrong('people', 'Tick at least one person first.'))

  expect(await api.changeMany({ people: all, action: 'suspend' })).toBe(`2 accounts suspended.${left}`)
  expect((await row(t, admin.id)).suspended_at).toBeNull()
  expect((await row(t, ann.id)).suspended_at).not.toBeNull()
  expect(await api.message({ people: all, subject: 'Hello', text: 'Welcome' })).toBe('Message sent to 1 person.')
  expect(await api.changeMany({ people: all, action: 'reinstate' })).toBe(`2 accounts active again.${left}`)
  expect(await api.changeMany({ people: [ann.id], action: 'force' })).toBe('1 person chooses a new password when they next open the site.')
  expect((await row(t, ann.id)).must_change_password).toBe(true)
  expect(await api.toCohort({ people: all, cohort_id: cohort.id })).toBe('3 people added to Year 9.')
  expect(await api.toCohort({ people: all, cohort_id: cohort.id })).toBe('0 people added to Year 9.')

  expect(await api.message({ people: [ann.id], subject: 'Trip', text: 'Bring a coat.\n\nAnd boots.' })).toBe('Message sent to 1 person.')
  await t.jobs.all()
  expect(await t.notices(ann)).toEqual([expect.objectContaining({ title: 'Trip', url: '/notifications' })])
  expect(await t.notices(bob)).toEqual([])
  expect((await t.mails()).filter((mail) => mail.to === ann.email)).toEqual([expect.objectContaining({ subject: 'Trip', text: expect.stringContaining('And boots.') })])
  await t.db.insertInto('user_preferences').values({ user_id: bob.id, name: 'notify.account.message.mail', value: 'false' }).execute()
  await api.message({ people: [bob.id], subject: 'Quiet', text: 'Only the bell.' })
  await t.jobs.all()
  expect(await t.notices(bob)).toEqual([expect.objectContaining({ title: 'Quiet' })])
  expect((await t.mails()).filter((mail) => mail.to === bob.email)).toEqual([])

  expect(await api.changeMany({ people: all, action: 'erase' })).toBe(`2 accounts deleted.${left}`)
  expect(await t.db.selectFrom('users').select('id').where('erased_at', 'is not', null).execute()).toHaveLength(2)
  expect(await t.db.selectFrom('cohort_members').select('user_id').execute()).toEqual([{ user_id: admin.id }])
  expect(await logged(t, 'users.erased')).toEqual([{ subject_id: null, data: { count: 2 } }])
  expect((await logged(t, 'users.messaged')).at(-1)?.data).toEqual({ count: 1, subject: 'Quiet' })
})

test('the file has everything about the ticked people, and no formula', async () => {
  const t = await makeKit()
  const manager = await t.make.manager()
  const field = await t.make.profileField({ shortname: 'house' })
  const ann = await t.make.user({ name: '=1+1', email: 'ann@noodle.test', timezone: 'Europe/London', last_access_at: new Date('2026-01-02T03:04:05Z') })
  await t.make.profileValue({ profile_field_id: field.id, user_id: ann.id, value: 'Red' })
  for (const name of ['Year 9', 'Chess']) await t.make.cohortMember({ cohort_id: (await t.make.cohort({ name })).id, user_id: ann.id })
  await t.make.user()
  expect(await t.as(manager).directory.users.download({ people: [ann.id] })).toBe(
    `\ufeffemail,name,role,timezone,suspended,profile_field_house,cohorts,"last access (UTC)"\nann@noodle.test,'=1+1,member,Europe/London,0,Red,"Chess, Year 9","2026-01-02 03:04"\n`,
  )
  expect(await logged(t, 'users.downloaded')).toEqual([{ subject_id: null, data: { count: 1 } }])
})

test('a new person gets an invitation, a cohort and answers', async () => {
  const t = await makeKit()
  await settings.change(t.ctx, { allowed_email_domains: 'school.test' })
  const admin = await t.make.administrator()
  const cohort = await t.make.cohort()
  await t.make.profileField({ shortname: 'house', default_value: 'Blue', position: 1 })
  await t.make.profileField({ shortname: 'day', type: 'date', position: 2 })
  const api = t.as(admin).directory.users
  expect((await api.newForm()).custom).toEqual({ house: 'Blue', day: '' })

  const form = { ...member, timezone: 'Europe/London', cohort_id: cohort.id, custom: { house: 'Red', day: '' } }
  await expect(api.add({ ...form, email: 'new@other.test' })).rejects.toMatchObject(wrong('email', 'cannot be used on this site'))
  await expect(api.add({ ...form, custom: { day: 'soon' } })).rejects.toMatchObject(wrong('custom.day', 'This is not a date.'))
  await expect(api.add({ ...form, cohort_id: 999 })).rejects.toMatchObject(gone)
  await api.add({ ...form, email: ' New@School.test ' })

  const person = await t.db.selectFrom('users').selectAll().where('email', '=', 'new@school.test').executeTakeFirstOrThrow()
  expect(person).toMatchObject({ timezone: 'Europe/London', site_role: 'member', email_verified_at: null })
  expect(await t.db.selectFrom('profile_values').select('value').where('user_id', '=', person.id).execute()).toEqual([{ value: 'Red' }])
  expect(await t.db.selectFrom('cohort_members').select(['user_id', 'added_by']).execute()).toEqual([{ user_id: person.id, added_by: admin.id }])
  await t.jobs.all()
  expect(await t.mails()).toEqual([expect.objectContaining({ to: 'new@school.test', subject: expect.stringContaining('Your account on') })])
  await expect(api.add(form)).rejects.toMatchObject(wrong('email', 'The email has already been taken.'))
})

test('two administrators who add one address at the same moment make one account', async () => {
  const t = await makeKit()
  const api = t.as(await t.make.administrator()).directory.users
  const answers = await Promise.allSettled([api.add(member), api.add(member)])
  expect(answers.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect(await t.db.selectFrom('users').select('id').where('email', '=', member.email).execute()).toHaveLength(1)
})

test('only an administrator gives a first password', async () => {
  const t = await makeKit()
  const api = t.as(await t.make.administrator()).directory.users
  const form = { ...member, invite: false }
  await expect(api.add(form)).rejects.toMatchObject(wrong('password', 'Fill in this field.'))
  await api.add({ ...form, password: 'First-one-77' })
  const person = await t.db.selectFrom('users').selectAll().where('email', '=', member.email).executeTakeFirstOrThrow()
  expect(await compare('First-one-77', person.password)).toBe(true)
  expect(person).toMatchObject({ must_change_password: true, email_verified_at: expect.any(Date) })
  await t.jobs.all()
  expect(await t.mails()).toEqual([])
  expect(JSON.stringify(await t.db.selectFrom('audit_events').selectAll().execute())).not.toContain('First-one-77')

  const manager = t.as(await t.make.manager()).directory.users
  await expect(manager.add({ ...form, email: 'other@school.test', password: 'First-one-77' })).rejects.toMatchObject(forbidden)
  await expect(manager.add({ ...member, email: 'other@school.test', role: 'manager' as never })).rejects.toMatchObject(forbidden)
  expect((await manager.newForm()).roles).toEqual(['member'])
})

test('a link for somebody who joined, an invitation for somebody who did not', async () => {
  const t = await makeKit()
  const joined = await t.make.user()
  const invited = await t.make.user({ email_verified_at: null })
  const suspended = await t.make.user({ suspended_at: new Date() })
  const api = t.as(await t.make.administrator()).directory.users
  await api.passwordLink({ userId: joined.id })
  await api.passwordLink({ userId: invited.id })
  await expect(api.passwordLink({ userId: suspended.id })).rejects.toMatchObject(forbidden)
  await api.resendInvitation({ userId: invited.id })
  for (const one of [joined, suspended]) await expect(api.resendInvitation({ userId: one.id })).rejects.toMatchObject(forbidden)
  await t.jobs.all()
  const mails = await t.mails()
  const subjects = (to: string) => mails.filter((mail) => mail.to === to).map((mail) => mail.subject)
  expect(subjects(joined.email)).toEqual(['Choose a new password'])
  expect(subjects(invited.email)).toHaveLength(2)
  expect(subjects(suspended.email)).toEqual([])
})

test('a new address has to be confirmed, and follows the rule for addresses', async () => {
  const t = await makeKit()
  await settings.change(t.ctx, { allowed_email_domains: 'school.test' })
  const admin = await t.make.administrator()
  const person = await t.make.user({ email: 'old@elsewhere.test' })
  const invited = await t.make.user({ email: 'typo@school.test', email_verified_at: null })
  const api = t.as(admin).directory.users
  // An address from before the rule may stay.
  await api.save({ userId: person.id, name: 'Renamed', email: person.email })
  expect(await row(t, person.id)).toMatchObject({ name: 'Renamed', email_verified_at: expect.any(Date) })
  await expect(api.save({ userId: person.id, name: 'Renamed', email: 'new@elsewhere.test' })).rejects.toMatchObject(wrong('email', 'domain'))
  await expect(api.save({ userId: person.id, name: 'Renamed', email: invited.email })).rejects.toMatchObject(wrong('email', 'already been taken'))
  await t.db.insertInto('password_reset_tokens').values({ email: person.email, token: 'x' }).execute()
  await api.save({ userId: person.id, name: 'Renamed', email: 'Moved@school.test' })
  expect(await row(t, person.id)).toMatchObject({ email: 'moved@school.test', email_verified_at: null })
  expect(await t.db.selectFrom('password_reset_tokens').selectAll().execute()).toEqual([])
  await api.save({ userId: invited.id, name: invited.name, email: 'right@school.test' })
  await t.jobs.all()
  const mails = (await t.mails()).map(({ to, subject }) => `${to}: ${subject}`)
  expect(mails.toSorted()).toEqual([
    'moved@school.test: Confirm your email address',
    'old@elsewhere.test: Your email address was changed',
    expect.stringMatching(/^right@school\.test: Your account on/),
  ])
  await expect(api.save({ userId: admin.id, name: admin.name, email: 'me@school.test' })).rejects.toMatchObject(wrong('email', 'Edit profile'))
})

test('how somebody logs in is only for those who can help with it', async () => {
  const t = await makeKit()
  const person = await t.make.user({ two_factor_confirmed_at: new Date(), must_change_password: true })
  const seen = async (who: Awaited<ReturnType<typeof t.make.user>>) => {
    const answer = await t.as(who).directory.users.get({ userId: person.id })
    return answer.erased ? null : [answer.twoStep, answer.must_change_password]
  }
  expect(await seen(await t.make.administrator())).toEqual([true, true])
  expect(await seen(await t.make.manager())).toEqual([false, false])
})

test('a manager looks, but changes nobody', async () => {
  const t = await makeKit()
  const person = await t.make.user({ name: 'Target' })
  const api = t.as(await t.make.manager()).directory.users
  expect(await api.get({ userId: person.id })).toMatchObject({
    name: 'Target',
    fields: [],
    may: { update: false, resetSignIn: false, changeRole: false, suspend: false, erase: false },
  })
  for (const action of ['suspend', 'reinstate', 'force', 'erase'] as const) await expect(api.changeMany({ people: [person.id], action })).rejects.toMatchObject(forbidden)
})

test('an administrator does not demote, suspend or erase themself, and the last one stays', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const other = await t.make.administrator()
  const api = t.as(admin).directory.users
  await expect(api.changeRole({ userId: admin.id, role: 'member' })).rejects.toMatchObject(forbidden)
  await expect(api.suspend({ userId: admin.id })).rejects.toMatchObject(forbidden)
  await expect(api.erase({ userId: admin.id })).rejects.toMatchObject(forbidden)
  // Each puts the other out at the same moment.
  await Promise.allSettled([api.changeRole({ userId: other.id, role: 'member' }), t.as(other).directory.users.suspend({ userId: admin.id })])
  expect(await t.db.selectFrom('users').select('id').where('site_role', '=', 'admin').where('suspended_at', 'is', null).execute()).toHaveLength(1)
})

test('a role is given, and written down', async () => {
  const t = await makeKit()
  const person = await t.make.user()
  const doubtful = await t.make.user({ email_verified_at: null, first_login_at: new Date() })
  const api = t.as(await t.make.administrator()).directory.users
  await expect(api.changeRole({ userId: person.id, role: 'boss' as never })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await api.changeRole({ userId: person.id, role: 'manager' })
  await api.changeRole({ userId: person.id, role: 'manager' })
  expect((await row(t, person.id)).site_role).toBe('manager')
  expect(await logged(t, 'user.role_changed')).toEqual([{ subject_id: person.id, data: { old: 'member', new: 'manager' } }])
  await expect(api.changeRole({ userId: doubtful.id, role: 'admin' })).rejects.toMatchObject(wrong('account', 'has not confirmed'))
})

test('site roles are given by address and taken away', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const person = await t.make.user()
  const erased = await t.make.user({ erased_at: new Date() })
  const { roles } = t.as(admin).directory
  for (const email of ['nobody@example.com', erased.email]) await expect(roles.give({ email, role: 'manager' })).rejects.toMatchObject(wrong('email', 'Nobody on this site'))
  await roles.give({ email: person.email, role: 'manager' })
  expect(await roles.staff()).toMatchObject({ admin: [{ id: admin.id, twoStep: false }], manager: [{ id: person.id }] })
  await roles.take({ userId: person.id })
  expect((await row(t, person.id)).site_role).toBe('member')
  await expect(roles.take({ userId: admin.id })).rejects.toMatchObject(forbidden)
})

test('suspending ends every session, and can be undone', async () => {
  const t = await makeKit()
  const person = await t.make.user()
  await t.make.session({ user_id: person.id })
  const api = t.as(await t.make.administrator()).directory.users
  await api.suspend({ userId: person.id })
  expect(await t.db.selectFrom('sessions').select('id').where('user_id', '=', person.id).execute()).toEqual([])
  expect((await row(t, person.id)).suspended_at).not.toBeNull()
  await api.reinstate({ userId: person.id })
  expect((await row(t, person.id)).suspended_at).toBeNull()
  expect(await logged(t, 'user.suspended')).toHaveLength(1)
  expect(await logged(t, 'user.reinstated')).toHaveLength(1)
})

test('help for somebody who cannot log in', async () => {
  const t = await makeKit()
  const person = await t.make.user({ two_factor_secret: 'x', two_factor_confirmed_at: new Date() })
  const api = t.as(await t.make.administrator()).directory.users
  await api.forcePassword({ userId: person.id })
  await api.resetTwoStep({ userId: person.id })
  expect(await row(t, person.id)).toMatchObject({ must_change_password: true, two_factor_secret: null, two_factor_confirmed_at: null })
  expect(await logged(t, 'user.two_factor_reset')).toHaveLength(1)
})

test('an erased account cannot be changed or brought back', async () => {
  const t = await makeKit()
  const { id: userId } = await t.make.user({ name: 'Real Name', email: 'real@example.com' })
  const api = t.as(await t.make.administrator()).directory.users
  await api.erase({ userId })
  expect(await api.get({ userId })).toEqual({ id: userId, name: `Former user #${userId}`, erased: true })
  await expect(api.save({ userId, name: 'X', email: 'x@example.com' })).rejects.toMatchObject(gone)
  await expect(api.saveFields({ userId, custom: {} })).rejects.toMatchObject(gone)
  await expect(api.changeRole({ userId, role: 'manager' })).rejects.toMatchObject(gone)
  for (const change of [api.suspend, api.reinstate, api.erase, api.passwordLink, api.resendInvitation, api.forcePassword, api.resetTwoStep]) {
    await expect(change({ userId })).rejects.toMatchObject(gone)
  }
  expect(JSON.stringify(await t.db.selectFrom('audit_events').selectAll().execute())).not.toContain('real@example.com')
})

test('answers to the extra fields: a default, and no answer twice', async () => {
  const t = await makeKit()
  await t.make.profileField({ shortname: 'house', type: 'menu', options: ['Red', 'Blue'], default_value: 'Blue' })
  await t.make.profileField({ shortname: 'number', unique_values: true })
  const [ann, bob] = [await t.make.user(), await t.make.user()]
  const api = t.as(await t.make.administrator()).directory.users
  expect(await api.get({ userId: ann.id })).toMatchObject({ custom: { house: 'Blue', number: '' } })
  await api.saveFields({ userId: ann.id, custom: { house: 'Red', number: 'A1' } })
  await api.saveFields({ userId: ann.id, custom: { house: 'Red', number: 'A1' } })
  await expect(api.saveFields({ userId: bob.id, custom: { number: ' A1 ' } })).rejects.toMatchObject(wrong('custom.number', 'Somebody else already has this answer.'))
  await api.saveFields({ userId: bob.id, custom: { number: 'A2' } })
  expect(await api.get({ userId: ann.id })).toMatchObject({ custom: { house: 'Red', number: 'A1' } })
})

test('the list asks as many questions for many people as for one', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const cohort = await t.make.cohort()
  const count = async () => {
    let queries = 0
    const ctx = await t.ctxOf(admin)
    const db = ctx.db.withPlugin({
      transformQuery({ node }) {
        queries++
        return node
      },
      transformResult: async ({ result }) => result,
    })
    await usersRouter.createCaller({ ...ctx, db }).list({})
    return queries
  }
  const one = await count()
  for (let i = 0; i < 10; i++) await t.make.cohortMember({ cohort_id: cohort.id, user_id: (await t.make.user()).id })
  expect(await count()).toBe(one)
})
