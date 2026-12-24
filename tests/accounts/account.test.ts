import { existsSync, readdirSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { beforeEach, expect, test } from 'vitest'
import type { Context } from '../../server/core/context.ts'
import { onDisk } from '../../server/core/files.ts'
import { settings } from '../../server/core/settings.ts'
import { allFields, answerProblems, saveAnswers, shownFields } from '../../server/modules/accounts/custom-fields.ts'
import { approveRequest, openRequest, rejectRequest } from '../../server/modules/accounts/data-requests.ts'
import { deletePolicy, savePolicy } from '../../server/modules/accounts/policies.ts'
import { calendarPreferences } from '../../server/modules/accounts/profile.ts'
import { parseTags } from '../../shared/accounts.ts'
import { initials } from '../../shared/initials.ts'
import { type Kit, makeKit, type Row, testPassword } from '../kit/index.ts'
import { openBrowser, wrong } from './browser.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
  await t.at('2026-01-05 09:00')
})
/** Calls of the modules that administrators work with. */
const asPerson = async (person: Row<'users'>) => ({ ...t.ctx, memo: new Map(), user: person, session: { id: 'x', user_id: person.id, data: {} } }) as Context as never
const fresh = (id: number) => t.db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
const exported = () => (existsSync(onDisk('exports')) ? readdirSync(onDisk('exports')) : [])

const profile = (user: Row<'users'>, more: object = {}) => ({
  name: user.name,
  email: user.email,
  email_visibility: 'course' as const,
  city: '',
  country: '',
  timezone: '',
  description: '',
  avatar_description: '',
  interests: '',
  web_page: '',
  phone: '',
  email_notifications: true,
  ...more,
})

test('people change their own profile, and only what is on the form', async () => {
  const user = await t.make.user()
  const api = t.as(user).accounts
  await api.saveProfile(
    profile(user, {
      name: ' Test User ',
      city: 'Lahore',
      country: 'PK',
      timezone: 'Asia/Karachi',
      interests: 'chess,  Chess, night  sky,',
      web_page: 'https://example.com/me',
      phone: '+92 (42) 1-2',
      email_notifications: false,
      site_role: 'admin',
      suspended_at: null,
    }),
  )
  expect(await fresh(user.id)).toMatchObject({
    name: 'Test User',
    city: 'Lahore',
    country: 'PK',
    timezone: 'Asia/Karachi',
    interests: ['chess', 'night sky'],
    phone: '+92 (42) 1-2',
    email_notifications: false,
    site_role: 'member',
    email_verified_at: user.email_verified_at,
  })
  expect(await api.profile()).toMatchObject({ interests: 'chess, night sky', picture: null, timezoneForced: false })

  const bad = { timezone: 'Mars/Base', country: 'XX', web_page: 'javascript:alert(1)', phone: 'call me' }
  expect(Object.keys((await wrong(api.saveProfile(profile(user, bad)))) as object).toSorted()).toEqual(Object.keys(bad).toSorted())
  await settings.change(t.ctx, { force_timezone: true })
  await api.saveProfile(profile(user, { timezone: 'Europe/Rome' }))
  expect((await fresh(user.id)).timezone).toBe('Asia/Karachi')
})

test('a new address needs the password, tells the old address, and must be confirmed before going on', async () => {
  const user = await t.make.user({ email: 'owner@noodle.test' })
  await t.make.user({ email: 'taken@noodle.test' })
  const api = t.as(user).accounts
  const move = (email: string, current_password = '') => wrong(api.saveProfile(profile(user, { email, current_password })))
  expect(await move('attacker@noodle.test')).toEqual({ current_password: 'Fill in your password.' })
  expect(await move('attacker@noodle.test', 'wrong')).toEqual({ current_password: 'The password is incorrect.' })
  expect(await move('Taken@Noodle.test', testPassword)).toEqual({ email: 'The email has already been taken.' })
  expect((await fresh(user.id)).email).toBe('owner@noodle.test')

  await t.db.insertInto('password_reset_tokens').values({ email: user.email, token: 'x' }).execute()
  expect(await api.saveProfile(profile(user, { email: 'New@Noodle.test', current_password: testPassword }))).toEqual({ emailChanged: true })
  expect(await fresh(user.id)).toMatchObject({ email: 'new@noodle.test', email_verified_at: null })
  expect(await t.db.selectFrom('password_reset_tokens').selectAll().execute()).toEqual([])
  expect(await wrong(api.browsers())).toBe('FORBIDDEN')
  await t.jobs.all()
  const mails = (await t.mails()).map(({ to, subject }) => `${to}: ${subject}`).toSorted()
  expect(mails).toEqual(['new@noodle.test: Confirm your email address', 'owner@noodle.test: Your email address was changed'])
  expect((await t.mails()).find((mail) => mail.to === 'owner@noodle.test')?.text).not.toContain('new@noodle.test')
})

test('emails to confirm an address are limited however they are asked for', async () => {
  const user = await t.make.user({ email_verified_at: null })
  const api = t.as(user).accounts
  const often = { email: 'Too many tries. Wait a minute, then try again.' }
  for (let n = 1; n <= 6; n++) expect(await wrong(api.resendVerifyLink())).toBe('ok')
  expect(await wrong(api.resendVerifyLink())).toEqual(often)
  const change = () => wrong(api.saveProfile(profile(user, { email: 'new@noodle.test', current_password: testPassword })))
  expect(await change()).toEqual(often)
  await t.at('2026-01-05 09:02')
  expect(await change()).toBe('ok')
})

test('a picture is replaced and removed, and the old file goes', async () => {
  const user = await t.make.user()
  const api = t.as(user).accounts
  const jpg = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), Buffer.alloc(50), Buffer.from('ffd9', 'hex')])
  const upload = () => t.http(user).upload('me.jpg', jpg)
  await api.saveProfile(profile(user, { picture: await upload(), avatar_description: 'Me' }))
  const first = (await fresh(user.id)).avatar_file_id
  expect((await api.profile()).picture).toBe(`/files/${first}`)
  await api.saveProfile(profile(user, { picture: await upload(), avatar_description: 'Me again' }))
  const files = await t.db.selectFrom('files').select(['id', 'collection', 'attachable_id']).execute()
  expect(files).toEqual([{ id: (await fresh(user.id)).avatar_file_id, collection: 'avatar', attachable_id: user.id }])
  expect(files[0]?.id).not.toBe(first)
  const text = await t.http(user).upload('me.txt', 'hello')
  expect(await wrong(api.saveProfile(profile(user, { picture: text })))).toHaveProperty('picture')
  await api.saveProfile(profile(user, { remove_picture: true, avatar_description: 'Me' }))
  expect(await fresh(user.id)).toMatchObject({ avatar_file_id: null, avatar_description: null })
  expect(await t.db.selectFrom('files').select('id').execute()).toEqual([])
})

test('small helpers', () => {
  expect(parseTags('a, B,b , , c')).toEqual(['a', 'B', 'c'])
  expect(['ann', 'Ann Lee', 'Ann van der Lee', ''].map(initials)).toEqual(['A', 'AL', 'AL', ''])
})

test('the calendar remembers how somebody wants it', async () => {
  const user = await t.make.user()
  const api = t.as(user).accounts
  expect(await api.calendarPreferences()).toEqual({ time_format: 'default', first_day: 'default', max_events: 10, lookahead: 21, remember: true })
  const chosen = { time_format: '12', first_day: '1', max_events: 5, lookahead: 60, remember: false } as const
  await api.saveCalendarPreferences(chosen)
  expect(await calendarPreferences({ ...t.ctx, memo: new Map() }, user.id)).toEqual(chosen)
  expect(await wrong(api.saveCalendarPreferences({ ...chosen, max_events: 21 }))).toEqual({ max_events: 'Enter a number from 1 to 20.' })
})

test('people agree to a policy, and again when it changes', async () => {
  const [policy, optional] = [await t.make.sitePolicy({ title: 'House rules' }), await t.make.sitePolicy({ title: 'Photos', optional: true })]
  const user = await t.make.user()
  const api = t.as(user).accounts
  expect(await wrong(api.browsers())).toBe('FORBIDDEN')
  // Who does not agree to a policy can still ask for their data.
  expect(await wrong(api.requests())).toBe('ok')
  const pending = async () => (await api.pendingPolicies()).map(({ title }) => title)
  expect(await pending()).toEqual(['House rules', 'Photos'])

  const versions = { [policy.id]: 1, [optional.id]: 1 }
  expect(await wrong(api.agree({ versions, agreed: [optional.id] }))).toEqual({ agreed: 'Tick every policy that is not optional.' })
  await Promise.all([api.agree({ versions, agreed: [policy.id] }), api.agree({ versions, agreed: [policy.id] })].map(wrong))
  expect(await wrong(api.browsers())).toBe('ok')
  expect(await pending()).toEqual(['Photos'])
  const agreed = await t.db.selectFrom('audit_events').select(['user_id', 'subject_id', 'data']).where('name', '=', 'policy.agreed').execute()
  expect(agreed).toEqual([{ user_id: user.id, subject_id: policy.id, data: { title: 'House rules', version: 1 } }])

  const admin = await asPerson(await t.make.administrator())
  const { id, created_at, updated_at, version, ...values } = policy
  await savePolicy(admin, id, { ...values, body: 'Be very kind' })
  expect(await wrong(api.browsers())).toBe('ok')
  await savePolicy(admin, id, { ...values, body: 'Be kind, always' }, true)
  expect(await wrong(api.browsers())).toBe('FORBIDDEN')

  // The text changed while it was read.
  expect(await wrong(api.agree({ versions, agreed: [id] }))).toEqual({ agreed: 'A policy has just changed. Please read it again.' })
  await api.agree({ versions: { ...versions, [id]: 2 }, agreed: [id] })
  expect(await wrong(deletePolicy(admin, id))).toEqual({ policy: 'People agreed to House rules, so it is kept as a record. Switch it off instead.' })
  expect(await wrong(deletePolicy(admin, optional.id))).toBe('ok')
})

test('visitors read only the active policies meant for everyone', async () => {
  const open = await t.make.sitePolicy({ title: 'Cookies', audience: 'everyone' })
  const inside = await t.make.sitePolicy({ title: 'Staff room' })
  const draft = await t.make.sitePolicy({ title: 'Secret draft', audience: 'everyone', status: 'draft' })
  const visitor = t.as(null).accounts
  expect((await visitor.policies()).map(({ title }) => title)).toEqual(['Cookies'])
  expect((await visitor.policy({ id: open.id })).title).toBe('Cookies')
  for (const { id } of [inside, draft]) expect(await wrong(visitor.policy({ id }))).toBe('NOT_FOUND')
  const user = t.as(await t.make.user()).accounts
  expect((await user.policy({ id: inside.id })).title).toBe('Staff room')
  expect(await wrong(user.policy({ id: draft.id }))).toBe('NOT_FOUND')
})

test('required details are asked for, and locked ones cannot be forged', async () => {
  await t.make.profileField({ shortname: 'house', type: 'menu', options: ['Red', 'Blue'], required: true })
  await t.make.profileField({ shortname: 'number', type: 'text', locked: true })
  await t.make.profileField({ shortname: 'card', type: 'text', unique_values: true })
  await t.make.profileField({ shortname: 'born', type: 'date' })
  const [user, other] = [await t.make.user(), await t.make.user()]
  const api = t.as(user).accounts
  expect(await wrong(api.browsers())).toBe('FORBIDDEN')
  expect(await wrong(api.saveDetails({ custom: {} }))).toEqual({ 'custom.house': 'Fill in this field.' })
  expect(await wrong(api.saveDetails({ custom: { house: 'Green', born: '2001-02-30' } }))).toEqual({
    'custom.house': 'Choose one from the list.',
    'custom.born': 'This is not a date.',
  })
  await api.saveDetails({ custom: { house: 'Red', number: 'forged', card: ' 77 ', born: '2001-02-28' } })
  expect(await wrong(api.browsers())).toBe('ok')
  expect((await api.details()).custom).toMatchObject({ house: 'Red', number: '', card: '77', born: '2001-02-28' })
  expect(await wrong(t.as(other).accounts.saveDetails({ custom: { house: 'Red', card: '77' } }))).toEqual({ 'custom.card': 'Somebody else already has this answer.' })
  // An empty answer takes the old one away.
  await api.saveDetails({ custom: { house: 'Blue', card: '' } })
  expect((await api.details()).custom).toMatchObject({ house: 'Blue', card: '' })
})

test('who may read an answer, and what site staff may leave empty', async () => {
  await t.make.profileField({ shortname: 'club', name: 'Club', type: 'text', visibility: 'everyone', required: true })
  await t.make.profileField({ shortname: 'phone', name: 'Home phone', type: 'text', visibility: 'user' })
  await t.make.profileField({ shortname: 'note', name: 'Note', type: 'checkbox', visibility: 'hidden' })
  const [user, other, manager] = [await t.make.user(), await t.make.user(), await t.make.manager()]
  const fields = await allFields(t.ctx)
  expect(await answerProblems(t.ctx, fields, {}, { strict: false, userId: user.id })).toEqual({})
  await saveAnswers(t.ctx, user.id, fields, { club: 'Chess', phone: '12', note: true })
  const read = async (viewer: Row<'users'>) => (await shownFields(await asPerson(viewer), user.id)).map(({ label, value }) => `${label}: ${value}`)
  expect(await read(other)).toEqual(['Club: Chess'])
  expect(await read(user)).toEqual(['Club: Chess', 'Home phone: 12'])
  expect(await read(manager)).toEqual(['Club: Chess', 'Home phone: 12', 'Note: Yes'])
})

test('somebody asks for a copy of their data, and only they can take it, for a week', async () => {
  const user = await t.make.user({ name: 'Ann Example' })
  const admin = await t.make.administrator()
  const work = await t.make.file({ attachable_type: 'user', attachable_id: user.id, uploaded_by: user.id, collection: 'private', name: 'mine.txt' })
  const asked = await Promise.all([1, 2].map(() => wrong(t.as(user).accounts.request({ type: 'export', note: null }))))
  expect(asked).toContainEqual({ type: 'This request is already waiting for an answer.' })
  const { id } = await t.db.selectFrom('data_requests').select('id').executeTakeFirstOrThrow()
  await approveRequest(await asPerson(admin), id)
  // A second approval does nothing.
  await approveRequest(await asPerson(admin), id)
  expect((await t.jobs.all()).filter((name) => name === 'accounts.export')).toHaveLength(1)
  expect((await t.notices(user)).map((notice) => notice.type)).toEqual(['account.data_ready'])

  const { requests } = await t.as(user).accounts.requests()
  expect(requests).toMatchObject([{ id, type: 'export', status: 'complete', url: `/account/data/${id}` }])
  // Not even an administrator may take somebody else's copy.
  expect((await t.http(admin).get(`/account/data/${id}`)).statusCode).toBe(404)
  expect((await t.http(null).get(`/account/data/${id}`)).statusCode).not.toBe(200)
  const answer = await t.http(user).get(`/account/data/${id}`)
  expect(answer.statusCode).toBe(200)
  expect(answer.headers['cache-control']).toBe('private, no-store')
  expect(answer.headers['content-disposition']).toContain('my-data-2026-01-05.zip')
  const files = unzipSync(answer.rawPayload)
  const data = JSON.parse(Buffer.from(files['data.json'] ?? []).toString())
  expect(data).toMatchObject({ exported_at: '2026-01-05T09:00:00.000Z', account: { name: 'Ann Example', email: user.email }, policies_agreed: [] })
  expect(JSON.stringify(data)).not.toContain(user.password)
  expect(Object.keys(files)).toHaveLength(existsSync(onDisk(work.path)) ? 2 : 1)

  await t.at('2026-01-13 09:00')
  await t.jobs.run('accounts.expire-exports')
  // Eight days end a session, so the person is here again.
  await t.db
    .updateTable('sessions')
    .set({ last_activity: Math.floor(Date.now() / 1000) })
    .execute()
  expect((await t.as(user).accounts.requests()).requests[0]).toMatchObject({ status: 'expired', url: null })
  expect(exported()).toEqual([])
  expect((await t.http(user).get(`/account/data/${id}`)).statusCode).toBe(404)
})

test('a copy that never finished can be tried again, and a late one changes nothing', async () => {
  const [user, admin] = [await t.make.user(), await t.make.administrator()]
  const by = await asPerson(admin)
  const id = await openRequest(await asPerson(user), user.id, { type: 'export', note: null })
  await approveRequest(by, id)
  const status = async () => (await t.db.selectFrom('data_requests').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status
  // Still busy, so there is nothing to answer.
  await rejectRequest(by, id)
  expect(await status()).toBe('processing')
  await t.at('2026-01-05 09:16')
  await rejectRequest(by, id)
  expect(await status()).toBe('rejected')
  await t.jobs.run('accounts.export', { requestId: id })
  expect(await status()).toBe('rejected')
  expect(exported()).toEqual([])
  expect(await wrong(openRequest(await asPerson(user), user.id, { type: 'export', note: null }))).toBe('ok')
})

test('an erased person leaves nothing behind that says who they were', async () => {
  const user = await t.make.user({ name: 'Ann Example', city: 'Lahore', interests: ['chess'], two_factor_secret: 'x', two_factor_confirmed_at: new Date() })
  const [admin, course] = [await t.make.administrator(), await t.make.course()]
  const enrolment = await t.make.enrolment({ course_id: course.id, user_id: user.id })
  await t.make.groupOf(course, [user])
  await t.make.cohortMember({ user_id: user.id })
  const picture = await t.make.file({ attachable_type: 'user', attachable_id: user.id, collection: 'avatar', uploaded_by: user.id })
  await t.db.updateTable('users').set({ avatar_file_id: picture.id }).where('id', '=', user.id).execute()
  await saveAnswers(t.ctx, user.id, [{ ...(await t.make.profileField({ shortname: 'club', type: 'text' })), options: [], type: 'text' }], { club: 'Chess' })
  const browser = openBrowser(t.db)
  await t.db.updateTable('users').set({ two_factor_confirmed_at: null }).where('id', '=', user.id).execute()
  await browser.ask((api) => api.logIn({ email: user.email, password: testPassword, remember: false }))
  await t.make.auditEvent({ name: 'completion.changed', course_id: course.id, user_id: admin.id, data: { student: 'Ann Example', done: true } })
  for (const about of [{ about_id: user.id }, { sender_id: user.id, course_id: 1 }, { about_id: user.id * 10 }]) {
    await t.make.notification({ notifiable_id: admin.id, data: JSON.stringify({ title: 'Ann Example wrote', url: '/', ...about }) })
  }
  const by = await asPerson(admin)
  const copy = await openRequest(await asPerson(user), user.id, { type: 'export', note: 'Call me on 01234' })
  await approveRequest(by, copy)
  await t.jobs.all()
  expect(exported()).toHaveLength(1)

  const erase = await openRequest(await asPerson(user), user.id, { type: 'erase', note: null })
  await approveRequest(by, erase)
  const now = new Date()
  expect(await fresh(user.id)).toMatchObject({
    name: `Former user #${user.id}`,
    email: `erased-${user.id}@example.invalid`,
    city: null,
    interests: null,
    avatar_file_id: null,
    two_factor_secret: null,
    erased_at: now,
    suspended_at: now,
  })
  expect(await browser.who()).toBeNull()
  expect(exported()).toEqual([])
  expect(await t.db.selectFrom('data_requests').select(['status', 'note', 'path']).orderBy('id').execute()).toEqual([
    { status: 'expired', note: null, path: null },
    { status: 'complete', note: null, path: null },
  ])
  for (const table of ['cohort_members', 'group_members', 'profile_values', 'sessions'] as const) expect(await t.db.selectFrom(table).selectAll().execute()).toEqual([])
  expect(await t.db.selectFrom('files').select('id').execute()).toEqual([])
  expect(await t.db.selectFrom('enrolments').select('ended_at').where('id', '=', enrolment.id).execute()).toEqual([{ ended_at: now }])
  expect((await t.notices(admin)).length).toBe(1)
  const log = JSON.stringify(await t.db.selectFrom('audit_events').select(['ip_address', 'data']).execute())
  expect(log).not.toContain('Ann Example')
  expect(log).not.toContain('192.0.2.1')
  expect(await t.db.selectFrom('audit_events').select('id').where('name', '=', 'user.erased').execute()).toHaveLength(1)
})

test('the last administrator stays, and nobody erases themselves', async () => {
  const [admin, other] = [await t.make.administrator(), await t.make.administrator()]
  const id = await openRequest(await asPerson(admin), admin.id, { type: 'erase', note: null })
  expect(await wrong(approveRequest(await asPerson(admin), id))).toBe('FORBIDDEN')
  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', other.id).execute()
  expect(await wrong(approveRequest(await asPerson(other), id))).toBe('FORBIDDEN')
  expect((await fresh(admin.id)).erased_at).toBeNull()
  expect(await t.db.selectFrom('data_requests').select('status').execute()).toEqual([{ status: 'pending' }])
})
