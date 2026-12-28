import { expect, test } from 'vitest'
import type { z } from 'zod'
import type { fieldForm, policyForm } from '../../shared/directory.ts'
import { makeKit } from '../kit/index.ts'

/** Cohorts, extra profile fields, policies and requests for data. */

const wrong = (field: string, message: string) => ({ cause: { fields: { [field]: expect.stringContaining(message) } } })
const gone = { code: 'NOT_FOUND' }

test('a cohort is made, filled and deleted', async () => {
  const t = await makeKit()
  const manager = await t.make.manager()
  const ann = await t.make.user({ name: 'Ann Example' })
  for (const given of [{ suspended_at: new Date() }, { erased_at: new Date() }, { email_verified_at: null, first_login_at: new Date() }])
    await t.make.user({ name: 'Ann Other', ...given })
  const invited = await t.make.user({ name: 'Ann Invited', email_verified_at: null })
  const { cohorts } = t.as(manager).directory
  const form = { name: 'Year 10', code: 'Y10', description: null, visible: true }
  await cohorts.save({ cohortId: null, form })
  await expect(cohorts.save({ cohortId: null, form: { ...form, name: 'Copy' } })).rejects.toMatchObject(wrong('code', 'already been taken'))
  const { id: cohortId } = await t.db.selectFrom('cohorts').select('id').executeTakeFirstOrThrow()
  await cohorts.save({ cohortId, form: { ...form, name: 'Year 11' } })
  await expect(cohorts.save({ cohortId: 999, form: { ...form, code: 'other' } })).rejects.toMatchObject(gone)

  // Suspended and erased people cannot be added, nor those who still have to confirm their address.
  const potential = (await cohorts.members({ cohortId, searchOut: 'ann' })).outside
  expect(potential.people.map((one) => one.name)).toEqual(['Ann Example', 'Ann Invited'])
  expect(await cohorts.add({ cohortId, people: [ann.id, invited.id] })).toBe(2)
  expect(await cohorts.add({ cohortId, people: [ann.id] })).toBe(0)
  expect(await cohorts.list({ q: 'y10' })).toMatchObject({ total: 1, cohorts: [{ name: 'Year 11', size: 2 }] })
  expect((await cohorts.members({ cohortId, searchIn: 'example' })).inside).toMatchObject({ total: 1, people: [{ id: ann.id }] })

  // Nothing ticked must not empty the cohort.
  expect(await cohorts.take({ cohortId, people: [] })).toBe(0)
  expect(await cohorts.take({ cohortId, people: [ann.id] })).toBe(1)
  await cohorts.remove({ cohortId })
  expect(await t.db.selectFrom('cohort_members').selectAll().execute()).toEqual([])
  expect(await t.db.selectFrom('users').select('id').where('id', '=', invited.id).execute()).toHaveLength(1)
  const events = await t.db.selectFrom('audit_events').select(['name', 'data']).orderBy('id').execute()
  expect(events).toEqual([
    { name: 'cohort.created', data: { name: 'Year 10' } },
    { name: 'cohort.updated', data: { name: 'Year 11' } },
    { name: 'cohort.members_changed', data: { added: 2 } },
    { name: 'cohort.members_changed', data: { removed: 1 } },
    { name: 'cohort.deleted', data: { name: 'Year 11', members: 1 } },
  ])
})

const question: z.infer<typeof fieldForm> = {
  name: 'House',
  shortname: 'house',
  type: 'text',
  options: '',
  visibility: 'user',
  default_value: '',
  required: false,
  locked: false,
  on_signup: false,
  unique_values: false,
}

test('profile fields are made, ordered and deleted', async () => {
  const t = await makeKit()
  const { fields } = t.as(await t.make.administrator()).directory
  const add = (given: Partial<typeof question>) => fields.save({ fieldId: null, form: { ...question, ...given } })
  await expect(add({ shortname: 'My House' })).rejects.toThrow('Use small letters, numbers and _ only')
  await expect(add({ type: 'menu', options: ' \n' })).rejects.toThrow('Fill in this field.')
  const menu = { type: 'menu' as const, options: 'Red\n\n Blue \r\nRed' }
  await expect(add({ ...menu, default_value: 'Green' })).rejects.toMatchObject(wrong('default_value', 'Choose one from the list.'))
  await add({ ...menu, default_value: 'Blue', unique_values: true })
  await expect(add({ name: 'Copy' })).rejects.toMatchObject(wrong('shortname', 'already been taken'))
  await add({ name: 'Number', shortname: 'number', unique_values: true, default_value: 'A1' })

  const [house, number] = await fields.list()
  // A menu has too few answers for "every answer is different", and one default cannot be different for everybody.
  expect(house).toMatchObject({ options: 'Red\nBlue', default_value: 'Blue', unique_values: false })
  expect(number).toMatchObject({ unique_values: true, default_value: '' })

  await fields.move({ fieldId: number?.id as number, step: -1 })
  await fields.move({ fieldId: number?.id as number, step: -1 })
  expect((await fields.list()).map((field) => field.shortname)).toEqual(['number', 'house'])
  await add({ name: 'Last', shortname: 'last' })
  expect((await fields.list()).map((field) => field.shortname)).toEqual(['number', 'house', 'last'])

  // The type is fixed once people may have answered.
  await fields.save({ fieldId: house?.id as number, form: { ...question, type: 'date', options: 'Red' } })
  expect((await fields.list())[1]).toMatchObject({ type: 'menu', options: 'Red' })

  await t.make.profileValue({ profile_field_id: house?.id, value: 'Red' })
  expect((await fields.list())[1]?.answers).toBe(1)
  await fields.remove({ fieldId: house?.id as number })
  expect(await fields.list()).toHaveLength(2)
  expect(await t.db.selectFrom('profile_values').selectAll().execute()).toEqual([])
})

// One that is not optional would stop the administrator of the test, too.
const text: z.infer<typeof policyForm> = {
  title: 'House rules',
  type: 'site',
  audience: 'everyone',
  summary: null,
  body: 'Be kind.',
  status: 'active',
  optional: true,
  minor: false,
}

test('a policy: a new text asks again, a small change does not', async () => {
  const t = await makeKit()
  const { policies } = t.as(await t.make.administrator({ name: 'Admin' })).directory
  await expect(policies.save({ policyId: null, form: { ...text, body: '' } })).rejects.toThrow('Fill in this field.')
  await policies.save({ policyId: null, form: text })
  const { id: policyId } = await t.db.selectFrom('policies').select('id').executeTakeFirstOrThrow()
  const save = (given: Partial<typeof text>) => policies.save({ policyId, form: { ...text, ...given } })
  const version = async () => (await policies.agreements({ policyId })).version

  // Nobody agreed yet, so nobody is asked again.
  expect(await save({ body: 'Be very kind.' })).toEqual({ askAgain: false })
  const ann = await t.make.user({ name: 'Ann' })
  await t.make.user({ name: 'Bob' })
  await t.make.user({ name: 'Cleo', suspended_at: new Date() })
  await t.make.policyAgreement({ policy_id: policyId, user_id: ann.id, version: 1 })
  expect(await save({ body: 'Be very  kind.', minor: true })).toEqual({ askAgain: false })
  expect(await save({ body: 'Be very  kind.', title: 'Rules' })).toEqual({ askAgain: false })
  expect(await version()).toBe(1)
  const names = async (show: 'agreed' | 'missing', q = '') => (await policies.agreements({ policyId, show, q })).people.map((one) => one.name)
  expect(await names('agreed')).toEqual(['Ann'])
  expect(await names('missing')).toEqual(['Admin', 'Bob'])
  expect(await names('missing', 'bo')).toEqual(['Bob'])
  expect(await names('missing', 'cleo')).toEqual([])

  expect(await save({ summary: 'Short.' })).toEqual({ askAgain: true })
  expect(await version()).toBe(2)
  expect(await policies.list()).toMatchObject([{ id: policyId, version: 2, agreed: 0, everAgreed: 1, status: 'active' }])
  expect(await names('missing', 'ann')).toEqual(['Ann'])
  await policies.switch({ policyId, on: false })
  expect(await policies.get({ policyId })).toMatchObject({ agreed: 0, values: { title: 'House rules', body: 'Be kind.', summary: 'Short.', status: 'inactive' } })
  // A text from Noodle 1 can end in an empty line. That is no new text.
  const old = await t.make.sitePolicy({ body: 'Be fair.\n', summary: ' ', status: 'draft' })
  await t.make.policyAgreement({ policy_id: old.id, user_id: ann.id, version: old.version })
  const { values } = await policies.get({ policyId: old.id })
  expect(await policies.save({ policyId: old.id, form: { ...values, title: 'Fairness' } })).toEqual({ askAgain: false })
  await t.db.deleteFrom('policy_agreements').where('policy_id', '=', old.id).execute()
  await policies.remove({ policyId: old.id })
  // Agreements are a record that has to stay.
  await expect(policies.remove({ policyId })).rejects.toMatchObject(wrong('policy', 'People agreed'))
  await policies.remove({ policyId: (await t.make.sitePolicy({ status: 'draft' })).id })
  expect(await policies.list()).toHaveLength(1)
})

test('requests for data are answered', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const person = await t.make.user({ name: 'Real Name' })
  const { requests } = t.as(admin).directory
  await expect(requests.add({ email: 'nobody@example.com', type: 'export', note: null })).rejects.toMatchObject(wrong('email', 'Nobody on this site'))
  await requests.add({ email: person.email.toUpperCase(), type: 'export', note: 'By phone' })
  await expect(requests.add({ email: person.email, type: 'export', note: null })).rejects.toMatchObject(wrong('type', 'already waiting'))
  await requests.add({ email: person.email, type: 'erase', note: null })
  const [erase, copy] = (await requests.list({})).requests
  expect(copy).toMatchObject({ name: 'Real Name', asker: admin.name, type: 'export', status: 'pending', note: 'By phone', answerable: true, handler: null })

  expect(await requests.approve({ requestId: copy?.id as number })).toEqual({ type: 'export' })
  await t.jobs.all()
  expect((await requests.list({ status: 'complete' })).requests).toMatchObject([{ id: copy?.id, handler: admin.name, answerable: false }])
  expect(await requests.approve({ requestId: erase?.id as number })).toEqual({ type: 'erase' })
  expect(await t.db.selectFrom('users').select('erased_at').where('id', '=', person.id).executeTakeFirst()).toEqual({ erased_at: expect.any(Date) })
  await expect(requests.reject({ requestId: 999 })).rejects.toMatchObject(gone)
})

test('the last administrator is not erased by a request, which goes on waiting', async () => {
  const t = await makeKit()
  const admin = await t.make.administrator()
  const { requests } = t.as(admin).directory
  const { id: requestId } = await t.make.dataRequest({ user_id: admin.id, type: 'erase' })
  await expect(requests.approve({ requestId })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await requests.list({})).requests).toMatchObject([{ status: 'pending' }])
  await requests.reject({ requestId })
  expect((await requests.list({ status: 'rejected' })).total).toBe(1)
})

test('a copy that takes too long can be started again', async () => {
  const t = await makeKit()
  const { requests } = t.as(await t.make.administrator()).directory
  await t.make.dataRequest({ status: 'processing', updated_at: new Date(Date.now() - 16 * 60_000) })
  await t.make.dataRequest({ status: 'processing' })
  expect((await requests.list({})).requests.map((one) => one.answerable)).toEqual([false, true])
})
