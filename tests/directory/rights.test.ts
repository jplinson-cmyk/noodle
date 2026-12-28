import { expect, test } from 'vitest'
import type { PersonContext } from '../../server/core/context.ts'
import type { AdminItem } from '../../server/core/module.ts'
import { directory } from '../../server/modules/directory/module.ts'
import { type Answer, category, course as courseRights, discussion, enrolment, grade, site, user } from '../../server/rights/index.ts'
import { roleAbilities } from '../../shared/directory.ts'
import { type Kit, makeKit } from '../kit/index.ts'

type Api = ReturnType<Kit['as']>
const nobody = { guest: 'login', stranger: 403, student: 403, otherStudent: 403, assistant: 403, teacher: 403 } as const

const newUser = (email: string) => ({
  name: 'New Person',
  email,
  role: 'member' as const,
  timezone: null,
  cohort_id: null,
  invite: true,
  password: '',
  must_change: true,
  custom: {},
})
const cohort = { name: 'Year 10', code: null, description: null, visible: true }
const policy = { title: 'Rules', type: 'site' as const, audience: 'everyone' as const, summary: null, body: 'Be kind.', status: 'draft' as const, optional: false, minor: false }
const field = {
  name: 'House',
  type: 'text' as const,
  options: '',
  visibility: 'user' as const,
  default_value: '',
  required: false,
  locked: false,
  on_signup: false,
  unique_values: false,
}

test('managers and administrators', { timeout: 180_000 }, async () => {
  const t = await makeKit()
  const course = await t.make.course()
  const { expectRights } = await t.everybody(course)
  const some = async () => (await t.make.user()).id
  const group = async () => (await t.make.cohort()).id
  let n = 0
  const calls: ((api: Api) => Promise<unknown>)[] = [
    (api) => api.directory.users.list({}),
    (api) => api.directory.users.ids({}),
    async (api) => api.directory.users.message({ people: [await some()], subject: 'Hello', text: 'Welcome' }),
    async (api) => api.directory.users.toCohort({ people: [await some()], cohort_id: await group() }),
    async (api) => api.directory.users.download({ people: [await some()] }),
    (api) => api.directory.users.newForm(),
    (api) => api.directory.users.add(newUser(`new${++n}@example.com`)),
    async (api) => api.directory.users.get({ userId: await some() }),
    (api) => api.directory.upload.form(),
    (api) => api.directory.cohorts.list({}),
    async (api) => api.directory.cohorts.save({ cohortId: await group(), form: cohort }),
    async (api) => api.directory.cohorts.remove({ cohortId: await group() }),
    async (api) => api.directory.cohorts.members({ cohortId: await group() }),
    async (api) => api.directory.cohorts.add({ cohortId: await group(), people: [await some()] }),
    async (api) => api.directory.cohorts.take({ cohortId: await group(), people: [await some()] }),
    (api) => api.directory.categories.tree(),
    (api) => api.directory.categories.form({ categoryId: course.category_id }),
    (api) => api.directory.categories.save({ categoryId: null, form: { parent_id: null, name: 'Science', idnumber: null, description: null } }),
    (api) => api.directory.categories.move({ categoryId: course.category_id, step: 1 }),
    (api) => api.directory.categories.sort({ categoryId: null, by: 'name', descending: false }),
    (api) => api.directory.categories.show({ categoryId: course.category_id, visible: true }),
    async (api) => api.directory.categories.remove({ categoryId: (await t.make.category()).id, into: null }),
    (api) => api.directory.courses.list({}),
    (api) => api.directory.courses.details({ courseId: course.id }),
    (api) => api.directory.courses.show({ courseId: course.id, visible: true }),
    (api) => api.directory.courses.move({ courses: [course.id], category_id: course.category_id }),
    async (api) => api.directory.courses.remove({ courseId: (await t.make.course()).id }),
    async (api) => api.directory.courses.restore({ courseId: (await t.make.course({ deleted_at: new Date() })).id }),
  ]
  for (const call of calls) await expectRights(call, { ...nobody, manager: 'ok', administrator: 'ok' })
  // With a file and a ticket that the server never gave out, those who may upload are stopped one step later.
  await expectRights((api) => api.directory.upload.next({ ticket: 'made-up' }), { ...nobody, manager: 403, administrator: 403 })
  const check = (api: Api) => api.directory.upload.check({ file: 'made-up', separator: ',', mode: 'add', role: 'member', cohort_id: null, invite: true })
  await expectRights(check, { ...nobody, manager: 400, administrator: 400 })
})

test('administrators only', { timeout: 180_000 }, async () => {
  const t = await makeKit()
  const { expectRights } = await t.everybody(await t.make.course())
  const some = async () => (await t.make.user()).id
  const added = async () => ({ policyId: (await t.make.sitePolicy({ status: 'draft' })).id })
  let n = 0
  const calls: ((api: Api) => Promise<unknown>)[] = [
    async (api) => api.directory.users.changeMany({ people: [await some()], action: 'suspend' }),
    async (api) => api.directory.users.save({ userId: await some(), name: 'Renamed', email: `moved${++n}@example.com` }),
    async (api) => api.directory.users.saveFields({ userId: await some(), custom: {} }),
    async (api) => api.directory.users.changeRole({ userId: await some(), role: 'manager' }),
    async (api) => api.directory.users.suspend({ userId: await some() }),
    async (api) => api.directory.users.reinstate({ userId: await some() }),
    async (api) => api.directory.users.erase({ userId: await some() }),
    async (api) => api.directory.users.passwordLink({ userId: await some() }),
    async (api) => api.directory.users.forcePassword({ userId: await some() }),
    async (api) => api.directory.users.resetTwoStep({ userId: await some() }),
    async (api) => api.directory.users.resendInvitation({ userId: (await t.make.user({ email_verified_at: null })).id }),
    (api) => api.directory.fields.list(),
    (api) => api.directory.fields.save({ fieldId: null, form: { ...field, shortname: `house${++n}` } }),
    async (api) => api.directory.fields.move({ fieldId: (await t.make.profileField()).id, step: 1 }),
    async (api) => api.directory.fields.remove({ fieldId: (await t.make.profileField()).id }),
    (api) => api.directory.roles.staff(),
    async (api) => api.directory.roles.give({ email: (await t.make.user()).email, role: 'manager' }),
    async (api) => api.directory.roles.take({ userId: (await t.make.manager()).id }),
    (api) => api.directory.policies.list(),
    async (api) => api.directory.policies.get(await added()),
    (api) => api.directory.policies.save({ policyId: null, form: policy }),
    async (api) => api.directory.policies.switch({ ...(await added()), on: false }),
    async (api) => api.directory.policies.remove(await added()),
    async (api) => api.directory.policies.agreements({ ...(await added()), show: 'missing' }),
    (api) => api.directory.requests.list({}),
    async (api) => api.directory.requests.add({ email: (await t.make.user()).email, type: 'export', note: null }),
    async (api) => api.directory.requests.approve({ requestId: (await t.make.dataRequest()).id }),
    async (api) => api.directory.requests.reject({ requestId: (await t.make.dataRequest()).id }),
  ]
  for (const call of calls) await expectRights(call, { ...nobody, manager: 403, administrator: 'ok' })
})

test('the menu follows the role', async () => {
  const t = await makeKit()
  const items: AdminItem[] = directory.menus.admin
  const labels = async (user: Awaited<ReturnType<typeof t.make.user>>) => {
    const ctx = await t.ctxOf(user)
    const shown = await Promise.all(items.map(async (item) => ((await item.can?.(ctx)) === 'yes' ? item.label : null)))
    return shown.filter(Boolean)
  }
  expect(await labels(await t.make.user())).toEqual([])
  expect(await labels(await t.make.manager())).toEqual([
    'Browse list of users',
    'Add a new user',
    'Upload users',
    'Cohorts',
    'Roles and what they can do',
    'Manage courses and categories',
    'Add a category',
  ])
  // Without `can` the core keeps an item for administrators.
  expect(items.filter((item) => !item.can).map((item) => item.label)).toEqual(['User profile fields', 'Site administrators', 'Policies', 'Data requests'])
})

test('the page about roles says what the rights say', async () => {
  const t = await makeKit()
  const course = await t.make.course()
  const student = await t.make.student(course)
  const topic = await t.make.discussion({ activity_id: (await t.make.activity({ course_id: course.id, type: 'forum' })).id })
  const people = [await t.make.administrator(), await t.make.manager(), await t.make.teacher(course), await t.make.assistant(course), student]
  const rules: Partial<Record<keyof typeof roleAbilities, (ctx: PersonContext) => Promise<Answer>>> = {
    'Change site settings': site.manageSettings,
    'Edit, suspend or delete accounts': async (ctx) => user.suspend(ctx, await t.make.user()),
    'Add new members': (ctx) => user.create(ctx, 'member'),
    'Manage cohorts and categories': category.create,
    'Create, delete and restore courses': courseRights.create,
    'Enrol teachers': (ctx) => enrolment.create(ctx, course, 'teacher'),
    'Enrol students and assistants': (ctx) => enrolment.create(ctx, course, 'student'),
    'Change course content and settings': (ctx) => courseRights.update(ctx, course),
    'See all work and give marks': (ctx) => grade.update(ctx, { course_id: course.id }, student.id),
    'Look after forums': (ctx) => discussion.moderate(ctx, topic),
  }
  for (const [task, rule] of Object.entries(rules)) {
    const may = await Promise.all(people.map(async (one) => ((await rule(await t.ctxOf(one))) === 'yes' ? 1 : 0)))
    expect([task, may]).toEqual([task, roleAbilities[task as keyof typeof roleAbilities]])
  }
})
