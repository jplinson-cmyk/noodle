import { rm } from 'node:fs/promises'
import { sql } from 'kysely'
import { expect, test } from 'vitest'
import { settings } from '../../server/core/settings.ts'
import type { RowCounts, UploadRow } from '../../shared/directory.ts'
import { type Kit, makeKit, type Row } from '../kit/index.ts'

const wrong = (field: string, message: string) => ({ cause: { fields: { [field]: expect.stringContaining(message) } } })
const long = { timeout: 120_000 }
const counts = (add: number, update: number, skip: number, error: number): RowCounts => ({ add, update, skip, error })
const plain = {
  separator: ',' as const,
  mode: 'add' as 'add' | 'update' | 'both',
  role: 'member' as 'admin' | 'manager' | 'member',
  cohort_id: null as number | null,
  invite: true,
}

async function check(t: Kit, who: Row<'users'>, csv: string, given: Partial<Record<keyof typeof plain, unknown>> = {}) {
  const file = await t.http(who).upload('people.csv', csv)
  return t.as(who).directory.upload.check({ ...plain, ...(given as Partial<typeof plain>), file })
}

/** Lets every row be done, as the page does. */
async function finish(t: Kit, who: Row<'users'>, first: string) {
  let ticket: string | null = first
  const problems: UploadRow[] = []
  let csv = ''
  let last = { counts: counts(0, 0, 0, 0), stopped: false, done: 0 }
  // Bounded, because an upload that never ends is one of the things that can go wrong.
  for (let i = 0; i < 30 && ticket !== null; i++) {
    const answer: Awaited<ReturnType<ReturnType<Kit['as']>['directory']['upload']['next']>> = await t.as(who).directory.upload.next({ ticket })
    ticket = answer.ticket
    problems.push(...answer.problems)
    csv += answer.csv
    last = answer
  }
  expect(ticket).toBeNull()
  return { ...last, problems, csv }
}

const withAddress = (t: Kit, email: string) => t.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst()

test('people are added after a look at what would happen', long, async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const existing = await t.make.user({ email: 'here@example.com', name: 'Old Name' })
  const cohort = await t.make.cohort({ name: 'Year 10' })
  await t.make.profileField({ shortname: 'house' })
  let file = '\ufeffemail;firstname;lastname;role;timezone;cohort;profile_field_house\r\n'
  file += 'Ann@Example.com;Ann;"Ex;ample";manager;Europe/London;Year 10;Red\r\n'
  file += 'here@example.com;New;Name;;;;\r\n\r\n'
  file += 'ann@example.com;Ann;Again;;;;\r\n'
  file += 'not-an-address;No;Body;;;;\r\n'
  file += 'cohort@example.com;No;Cohort;;;Year 99;\r\n'
  for (let i = 0; i < 12; i++) file += `many${i}@example.com;Many;${i};;;;\n`

  const checked = await check(t, admin, file, { separator: ';' })
  expect(checked).toMatchObject({ total: 17, counts: counts(13, 0, 1, 3) })
  expect(checked.rows).toHaveLength(10)
  expect(checked.rows[0]).toEqual({ line: 2, email: 'ann@example.com', name: 'Ann Ex;ample', action: 'add', problems: [] })
  // The empty line counts, as it does in a spreadsheet.
  expect(checked.problems.map(({ line, problems }) => [line, ...problems])).toEqual([
    [3, 'Already has an account.'],
    [5, 'This address is already used on line 2.'],
    [6, 'This is not an email address.'],
    [7, 'There is no cohort called "Year 99".'],
  ])
  expect(await withAddress(t, 'ann@example.com')).toBeUndefined()

  const done = await finish(t, admin, checked.ticket)
  expect(done).toMatchObject({ done: 17, counts: counts(13, 0, 1, 3), stopped: false })
  expect(done.problems.map((row) => row.line)).toEqual([3, 5, 6, 7])
  expect(done.csv).toContain('7,cohort@example.com,"There is no cohort called ""Year 99""."\n')
  const ann = await withAddress(t, 'ann@example.com')
  expect(ann).toMatchObject({ name: 'Ann Ex;ample', site_role: 'manager', timezone: 'Europe/London' })
  expect(await t.db.selectFrom('cohort_members').select(['cohort_id', 'user_id']).execute()).toEqual([{ cohort_id: cohort.id, user_id: ann?.id }])
  expect(await t.db.selectFrom('profile_values').select('value').execute()).toEqual([{ value: 'Red' }])
  expect(await t.db.selectFrom('users').select('name').where('id', '=', existing.id).executeTakeFirst()).toEqual({ name: 'Old Name' })
  await t.jobs.all()
  expect(await t.mails()).toHaveLength(13)
  expect(await t.db.selectFrom('audit_events').select('data').where('name', '=', 'users.uploaded').execute()).toEqual([{ data: { ...counts(13, 0, 1, 3), stopped: false } }])
})

test('an administrator changes people who are there', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const person = await t.make.user({ email: 'here@example.com', timezone: 'Europe/Paris' })
  const file = 'email,name,timezone,suspended\nhere@example.com,New Name,,1\nnew@example.com,Not Added,,\n'
  const checked = await check(t, admin, file, { mode: 'update' })
  expect((await finish(t, admin, checked.ticket)).counts).toEqual(counts(0, 1, 1, 0))
  expect(await withAddress(t, person.email)).toMatchObject({ name: 'New Name', timezone: 'Europe/Paris', suspended_at: expect.any(Date) })
  expect(await withAddress(t, 'new@example.com')).toBeUndefined()
})

test('a file that cannot be used is refused as a whole', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  for (const [csv, message] of [
    ['name\nAnn\n', 'one of them must be "email"'],
    ['email;name\na@example.com;Ann\n', 'Check the separator too.'],
    ['email,name,password\na@example.com,Ann,secret\n', 'Unknown columns: "password".'],
    ['email,name\n\n,\n', 'The file has no people in it.'],
    ['email,email,name\na@example.com,b@example.com,Ann\n', 'A column appears twice'],
    [`email,name\n${'a@example.com,Ann\n'.repeat(5001)}`, 'Use at most 5000 rows'],
  ] as const)
    await expect(check(t, admin, csv)).rejects.toMatchObject(wrong('file', message))
  await expect(t.as(admin).directory.upload.check({ ...plain, file: null })).rejects.toThrow('Choose a file.')
  await expect(t.as(admin).directory.upload.check({ ...plain, file: await t.http(admin).upload('people.pdf', '%PDF-1.4 x') })).rejects.toMatchObject(
    wrong('file', 'not the right type'),
  )
})

test('every value is checked, and says what is wrong', async () => {
  const t = await makeKit()
  await settings.change(t.ctx, { denied_email_domains: 'spam.test' })
  await t.make.profileField({ shortname: 'day', name: 'Birthday', type: 'date' })
  const admin = await t.make.administrator()
  const file = [
    'email,name,role,timezone,suspended,profile_field_day',
    'a@example.com,,,,,',
    'b@example.com,B,boss,,,',
    'c@example.com,C,,Mars/Base,,',
    'd@example.com,D,,,maybe,',
    'e@example.com,E,,,,soon',
    'f@spam.test,F,,,,',
    "g@example.com,'=G,,,0,2020-02-29",
  ].join('\n')
  const { rows } = await check(t, admin, file)
  expect(rows.map((row) => row.problems.join(' '))).toEqual([
    'The name is missing.',
    'There is no role called "boss".',
    'There is no time zone called "Mars/Base".',
    'Use 0 or 1 in the column suspended.',
    'Birthday: This is not a date.',
    'Addresses at this email domain cannot be used on this site.',
    '',
  ])
  // The quote that a downloaded file has in front of a formula goes away again.
  expect(rows[6]?.name).toBe('=G')
})

test('an answer the field does not take is refused, and takes nothing away', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const person = await t.make.user({ email: 'here@example.com' })
  const agreed = await t.make.profileField({ shortname: 'agreed', name: 'Agreed', type: 'checkbox' })
  await t.make.profileField({ shortname: 'about', name: 'About', type: 'textarea' })
  await t.db.insertInto('profile_values').values({ profile_field_id: agreed.id, user_id: person.id, value: '1' }).execute()

  const file = `email,profile_field_agreed,profile_field_about\nhere@example.com,yes,${'x'.repeat(5001)}\n`
  const { rows } = await check(t, admin, file, { mode: 'update' })
  expect(rows[0]?.problems).toEqual(['Agreed: Use 0 or 1.', 'About: Use at most 5000 characters.'])
})

test('a manager adds members, but hands out no roles and changes no accounts', async () => {
  const t = await makeKit()
  const manager = await t.make.manager()
  const boss = await t.make.administrator({ email: 'boss@example.com', name: 'Boss' })
  const file = 'email,name,role\none@example.com,One,admin\ntwo@example.com,Two,\nboss@example.com,Fool,member\n'
  await expect(check(t, manager, file, { role: 'admin' })).rejects.toMatchObject(wrong('role', 'cannot give'))
  const checked = await check(t, manager, file, { mode: 'both' })
  expect((await finish(t, manager, checked.ticket)).counts).toEqual(counts(1, 0, 0, 2))
  expect(await withAddress(t, 'one@example.com')).toBeUndefined()
  expect(await withAddress(t, 'two@example.com')).toMatchObject({ site_role: 'member' })
  expect(await withAddress(t, boss.email)).toMatchObject({ name: 'Boss', site_role: 'admin' })
  expect(await t.as(manager).directory.upload.form()).toMatchObject({ roles: ['member'], mayUpdate: false })
})

test('what was chosen stays as it was when the file was checked, and belongs to who chose it', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const { ticket } = await check(t, admin, 'email,name\none@example.com,One\n')
  const other = await t.make.administrator()
  await expect(t.as(other).directory.upload.next({ ticket })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(t.as(admin).directory.upload.next({ ticket: `${ticket.slice(0, -4)}AAAA` })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(t.as(await t.make.user()).directory.upload.next({ ticket })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await withAddress(t, 'one@example.com')).toBeUndefined()
})

test('one account that cannot be made does not stop the others', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const { ticket } = await check(t, admin, 'email,name\none@example.com,One\ntwo@example.com,Two\n')
  await sql`create function broken() returns trigger language plpgsql as $$ begin if new.email = 'one@example.com' then raise exception 'broken'; end if; return new; end $$`.execute(
    t.db,
  )
  await sql`create trigger broken before insert on users for each row execute function broken()`.execute(t.db)
  try {
    const done = await finish(t, admin, ticket)
    expect(done.counts).toEqual(counts(1, 0, 0, 1))
    expect(done.problems[0]?.problems).toEqual(['This row could not be saved.'])
  } finally {
    await sql`drop function broken cascade`.execute(t.db)
  }
  expect(await withAddress(t, 'two@example.com')).toBeDefined()
})

test('an upload that cannot go on stops and says so', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const cohort = await t.make.cohort()
  const { ticket } = await check(t, admin, 'email,name\none@example.com,One\n', { cohort_id: cohort.id })
  await t.as(admin).directory.cohorts.remove({ cohortId: cohort.id })
  expect(await finish(t, admin, ticket)).toMatchObject({ stopped: true, done: 0, counts: counts(0, 0, 0, 0) })
  expect(await withAddress(t, 'one@example.com')).toBeUndefined()
  expect(await t.db.selectFrom('audit_events').select('data').where('name', '=', 'users.uploaded').execute()).toEqual([{ data: { ...counts(0, 0, 0, 0), stopped: true } }])
})

test('a long list of problems: the page gets the first hundred, the file has all', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const checked = await check(t, admin, `email,name\n${Array.from({ length: 150 }, (_, i) => `=bad${i},Name\n`).join('')}`)
  expect(checked.counts.error).toBe(150)
  expect(checked.problems).toHaveLength(100)
  expect(checked.csv.split('\n')).toHaveLength(151)
  expect(checked.csv).toContain("151,'=bad149,")
})

test('people can be added without an invitation', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const { ticket } = await check(t, admin, 'email,name\none@example.com,One\n', { invite: false })
  expect((await finish(t, admin, ticket)).counts.add).toBe(1)
  expect(await withAddress(t, 'one@example.com')).toMatchObject({ email_verified_at: null })
  await t.jobs.all()
  expect(await t.mails()).toEqual([])
})

test('no two people get the same answer to a field where every answer is different', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const field = await t.make.profileField({ shortname: 'number', name: 'Number', unique_values: true })
  await t.make.profileValue({ profile_field_id: field.id, value: 'B2' })
  const file = 'email,name,profile_field_number\none@example.com,One,A1\ntwo@example.com,Two,A1\nthree@example.com,Three,\nfour@example.com,Four,B2\n'
  const checked = await check(t, admin, file)
  expect(checked.problems.map((row) => row.problems)).toEqual([['Number: this answer is already used on line 2.'], ['Number: Somebody else already has this answer.']])
  expect((await finish(t, admin, checked.ticket)).counts).toEqual(counts(2, 0, 0, 2))
  expect(await withAddress(t, 'two@example.com')).toBeUndefined()
})

test('somebody who never confirmed their address gets no role and no cohort this way', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  await t.make.user({ email: 'claims@example.com', email_verified_at: null, first_login_at: new Date() })
  const { problems } = await check(t, admin, 'email,role\nclaims@example.com,manager\n', { mode: 'both' })
  expect(problems[0]?.problems[0]).toContain('has not confirmed their email address yet')
})

test('a file that is gone stops the upload', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const { ticket } = await check(t, admin, 'email,name\none@example.com,One\n')
  const { config } = await import('../../server/config.ts')
  await rm(`${config.storage}/uploads`, { recursive: true, force: true })
  expect(await finish(t, admin, ticket)).toMatchObject({ stopped: true })
})
