import { z } from 'zod'
import { detailsForm } from '../../../shared/accounts.ts'
import {
  type BulkAction,
  bulkActions,
  counted,
  messageForm,
  newUserForm,
  people,
  picked,
  roleForm,
  type SiteRole,
  siteRoles,
  toCohortForm,
  type UserFilters,
  userFilters,
  userForm,
  userList,
} from '../../../shared/directory.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { cell, line } from '../../core/csv.ts'
import { startDownload } from '../../core/download.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { mailWorks } from '../../core/mail.ts'
import { notify } from '../../core/notify.ts'
import { settings } from '../../core/settings.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import { type Answer, allow, isAdmin, isYes, onlyAllowed, user as rights } from '../../rights/index.ts'
import { checkNewAddress } from '../accounts/addresses.ts'
import { allFields, answerProblems, answersForForm, editableFields, saveAnswers, viewField } from '../accounts/custom-fields.ts'
import { eraseAccount } from '../accounts/erase.ts'
import { invite } from '../accounts/invite.ts'
import { invitationDays } from '../accounts/links.ts'
import { sendInvitation, sendPasswordLink } from '../accounts/mails.ts'
import { checkNewPassword } from '../accounts/passwords.ts'
import { resetTwoStep } from '../accounts/two-step.ts'
import { askNewPassword, changeDetails, changeRole, createAccount, type Person, personOf, personsOf, reinstate, suspend } from './accounts.ts'
import { addToCohort, cohortNames, cohortOf } from './cohorts.ts'

const perPage = 30
const day = 24 * 3600_000

function matching(ctx: Context, { q, status, role, cohort, away }: UserFilters) {
  return ctx.db
    .selectFrom('users')
    .where('users.erased_at', 'is', null)
    .where((e) => e.or([contains<'users'>('users.name', q)(e), contains<'users'>('users.email', q)(e)]))
    .$if(status !== null, (query) => query.where('users.suspended_at', status === 'suspended' ? 'is not' : 'is', null))
    .$if(status === 'active', (query) => query.where('users.email_verified_at', 'is not', null))
    .$if(status === 'invited', (query) => query.where('users.email_verified_at', 'is', null))
    .$if(role !== null, (query) => query.where('users.site_role', '=', role))
    .$if(cohort !== null, (query) => query.where('users.id', 'in', (e) => e.selectFrom('cohort_members').select('user_id').where('cohort_id', '=', cohort)))
    .$if(away === 'never', (query) => query.where('users.last_access_at', 'is', null))
    .$if(typeof away === 'number', (query) => query.where('users.last_access_at', '<', new Date(Date.now() - Number(away) * day)))
}

/** Read again from the database, because the ids come from the browser. */
async function chosen(ctx: Context, ids: number[]): Promise<Person[]> {
  const people = await personsOf(ctx, ids)
  return people.length > 0 ? people : fieldErrors({ people: 'Tick at least one person first.' })
}

const inBulk: Record<BulkAction, { event: string; may: typeof rights.suspend; act: (ctx: Context, people: Person[]) => Promise<unknown>; done: (count: number) => string }> = {
  suspend: {
    event: 'users.suspended',
    may: rights.suspend,
    act: (ctx, people) => each(people, (one) => suspend(ctx, one)),
    done: (count) => `${counted(count, 'account', 'accounts')} suspended.`,
  },
  reinstate: {
    event: 'users.reinstated',
    may: rights.suspend,
    act: (ctx, people) => each(people, (one) => reinstate(ctx, one)),
    done: (count) => `${counted(count, 'account', 'accounts')} active again.`,
  },
  force: {
    event: 'users.password_change_forced',
    may: rights.resetSignIn,
    act: (ctx, people) =>
      askNewPassword(
        ctx,
        people.map((one) => one.id),
      ),
    done: (count) => `${people(count)} ${count === 1 ? 'chooses' : 'choose'} a new password when they next open the site.`,
  },
  // shortcut: all in one request, fine for some hundreds of people; make it a job when sites delete thousands at once.
  erase: {
    event: 'users.erased',
    may: rights.erase,
    act: (ctx, people) => each(people, (one) => eraseAccount(ctx, one.id)),
    done: (count) => `${counted(count, 'account', 'accounts')} deleted.`,
  },
}

async function each(people: Person[], act: (one: Person) => Promise<void>): Promise<void> {
  for (const one of people) await act(one)
}

/** Whom this administrator may not change, such as themselves, is left alone and counted. */
async function changeMany(ctx: PersonContext, action: BulkAction, ids: number[]): Promise<string> {
  if (!isAdmin(ctx.user)) refuse()
  const { event, may, act, done } = inBulk[action]
  const all = await chosen(ctx, ids)
  const allowed = await onlyAllowed(all, (one) => may(ctx, one))
  await inTransaction(ctx, async (ctx) => {
    await act(ctx, allowed)
    await audit(ctx, event, { data: { count: allowed.length } })
  })
  const left = all.length - allowed.length
  return done(allowed.length) + (left > 0 ? ` ${left} left out: you cannot do this to yourself or the last administrator.` : '')
}

async function peopleCsv(ctx: Context, ids: number[]): Promise<string> {
  const fields = await allFields(ctx)
  const [rows, values, cohorts] = await Promise.all([
    ctx.db
      .selectFrom('users')
      .select(['id', 'email', 'name', 'site_role', 'timezone', 'suspended_at', 'last_access_at'])
      .where('id', '=', oneOf(ids))
      .where('erased_at', 'is', null)
      .orderBy('name')
      .orderBy('id')
      .execute(),
    ctx.db.selectFrom('profile_values').select(['user_id', 'profile_field_id', 'value']).where('user_id', '=', oneOf(ids)).execute(),
    cohortsOf(ctx, ids),
  ])
  const answers = new Map(values.map((one) => [`${one.user_id} ${one.profile_field_id}`, one.value]))
  const head = ['email', 'name', 'role', 'timezone', 'suspended', ...fields.map((field) => `profile_field_${field.shortname}`), 'cohorts', 'last access (UTC)']
  const body = rows.map((one) => [
    one.email,
    one.name,
    one.site_role,
    one.timezone ?? '',
    one.suspended_at ? '1' : '0',
    ...fields.map((field) => answers.get(`${one.id} ${field.id}`) ?? ''),
    (cohorts.get(one.id) ?? []).map((cohort) => cohort.name).join(', '),
    one.last_access_at?.toISOString().slice(0, 16).replace('T', ' ') ?? '',
  ])
  // Excel reads the file as UTF-8 only with this mark at the start.
  return `\ufeff${[head, ...body].map((row) => `${line(row.map((text) => cell(text)))}\n`).join('')}`
}

async function cohortsOf(ctx: Context, ids: number[]): Promise<Map<number, { id: number; name: string }[]>> {
  const rows = await ctx.db
    .selectFrom('cohort_members')
    .innerJoin('cohorts', 'cohorts.id', 'cohort_members.cohort_id')
    .select(['cohort_members.user_id', 'cohorts.id', 'cohorts.name'])
    .where('cohort_members.user_id', '=', oneOf(ids))
    .orderBy('cohorts.name')
    .execute()
  return Map.groupBy(rows, (row) => row.user_id)
}

/** The site roles that this person may give to somebody new. */
export const rolesToGive = (ctx: Context) => onlyAllowed(Object.keys(siteRoles) as SiteRole[], (role) => rights.create(ctx, role))

async function addUser(ctx: PersonContext, form: z.infer<typeof newUserForm>): Promise<void> {
  // Whoever sets a password can log in as that person.
  if (!form.invite && !isAdmin(ctx.user)) refuse()
  allow(await rights.create(ctx, form.role))
  await checkNewAddress(ctx, form.email)
  if (!form.invite) {
    if (form.password === '') fieldErrors({ password: 'Fill in this field.' })
    await checkNewPassword(ctx, form.password)
  }
  const fields = await allFields(ctx)
  const problems = await answerProblems(ctx, fields, form.custom, { strict: false, userId: null })
  if (Object.keys(problems).length > 0) fieldErrors(problems)
  if (form.cohort_id !== null) await cohortOf(ctx, form.cohort_id)

  await inTransaction(ctx, async (ctx) => {
    const { name, email, role: site_role } = form
    const id = await (form.invite ? invite(ctx, { name, email, site_role }) : createAccount(ctx, { name, email, site_role, password: form.password, mustChange: form.must_change }))
    await ctx.db.updateTable('users').set({ timezone: form.timezone }).where('id', '=', id).execute()
    await saveAnswers(ctx, id, fields, form.custom)
    if (form.cohort_id !== null) await addToCohort(ctx, form.cohort_id, [id])
  })
}

const onlyId = z.object({ userId: z.number().int().min(1) })

/** Somebody whose account this person may change in this way. An erased account is gone for all of them. */
async function changeable(ctx: PersonContext, userId: number, may: (ctx: Context, person: Person) => Promise<Answer>): Promise<Person> {
  allow(await rights.viewAny(ctx))
  const one = await personOf(ctx, userId)
  allow(await may(ctx, one))
  return one
}

export const usersRouter = router({
  list: person.input(userList).query(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const { total } = await matching(ctx, input)
      .select((e) => e.fn.countAll<number>().as('total'))
      .executeTakeFirstOrThrow()
    const rows = await matching(ctx, input)
      .select(['id', 'name', 'email', 'site_role', 'suspended_at', 'email_verified_at', 'last_access_at'])
      .orderBy(input.sort, (order) => (input.dir === 'desc' ? order.desc() : order.asc()).nullsLast())
      .orderBy('id')
      .limit(perPage)
      .offset((input.page - 1) * perPage)
      .execute()
    const cohorts = await cohortsOf(
      ctx,
      rows.map((row) => row.id),
    )
    return {
      people: rows.map(({ suspended_at, email_verified_at, ...row }) => ({
        ...row,
        site_role: row.site_role as SiteRole,
        state: suspended_at ? ('suspended' as const) : email_verified_at ? ('active' as const) : ('invited' as const),
        cohorts: (cohorts.get(row.id) ?? []).map((cohort) => cohort.name),
      })),
      total,
      perPage,
      cohorts: await cohortNames(ctx),
    }
  }),

  /** Everybody who matches, for "Select all". */
  ids: person.input(userFilters).mutation(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    return (await matching(ctx, input).select('id').execute()).map((row) => row.id)
  }),

  changeMany: person.input(picked.extend({ action: z.enum(bulkActions) })).mutation(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    return changeMany(ctx, input.action, input.people)
  }),

  message: person.input(picked.extend(messageForm.shape)).mutation(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const to = (await chosen(ctx, input.people)).filter((one) => one.suspended_at === null).map((one) => one.id)
    await inTransaction(ctx, async (ctx) => {
      await notify(ctx, to, {
        type: 'account.message',
        title: input.subject,
        body: input.text,
        url: '/notifications',
        mail: { subject: input.subject, lines: input.text.split(/\s*\n\s*/), button: null },
      })
      await audit(ctx, 'users.messaged', { data: { count: to.length, subject: input.subject } })
    })
    return `Message sent to ${people(to.length)}.`
  }),

  toCohort: person.input(picked.extend(toCohortForm.shape)).mutation(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const { id, name } = await cohortOf(ctx, input.cohort_id)
    await chosen(ctx, input.people)
    return `${people(await addToCohort(ctx, id, input.people))} added to ${name}.`
  }),

  /** The file as text: which people it is about does not fit into an address. */
  download: person.input(picked).mutation(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const { length: count } = await chosen(ctx, input.people)
    await startDownload(ctx, 'users.downloaded', { data: { count } })
    return peopleCsv(ctx, input.people)
  }),

  /** What the form for somebody new needs. */
  newForm: person.query(async ({ ctx }) => {
    allow(await rights.create(ctx, 'member'))
    const fields = await allFields(ctx)
    return {
      roles: await rolesToGive(ctx),
      cohorts: await cohortNames(ctx),
      siteTimezone: await settings.get(ctx, 'timezone'),
      fields: fields.map(viewField),
      custom: await answersForForm(ctx, null, fields),
      invitationDays,
    }
  }),

  add: person.input(newUserForm).mutation(({ ctx, input }) => addUser(ctx, input)),

  /** The page of one account. Of an erased one only that it is erased. */
  get: person.input(onlyId).query(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const account = found(await ctx.db.selectFrom('users').select(['id', 'name', 'erased_at']).where('id', '=', input.userId).executeTakeFirst())
    if (account.erased_at) return { id: account.id, name: account.name, erased: true as const }
    const one = await personOf(ctx, account.id)
    const { id, name, email, site_role, suspended_at, must_change_password } = one
    const may = async (ask: (ctx: Context, person: Person) => Promise<Answer>) => isYes(await ask(ctx, one))
    const update = await may(rights.update)
    const fields = update ? await editableFields(ctx) : []
    const verified = one.email_verified_at !== null
    // How somebody logs in is only for whoever may help them with it.
    const signIn = await may(rights.resetSignIn)
    return {
      erased: false as const,
      id,
      name,
      email,
      site_role: site_role as SiteRole,
      suspended_at,
      verified,
      must_change_password: signIn && must_change_password,
      twoStep: signIn && one.two_factor_confirmed_at !== null,
      /** They choose a new password through a link in their email, so knowing the old one is not enough. */
      byLink: signIn && mailWorks && one.email_verified_at !== null && one.created_at !== null && one.email_verified_at > one.created_at,
      cohorts: ((await cohortsOf(ctx, [id])).get(id) ?? []).map((cohort) => ({ id: cohort.id, name: cohort.name })),
      fields: fields.map(viewField),
      custom: await answersForForm(ctx, id, fields),
      may: {
        update,
        resetSignIn: signIn,
        changeRole: await may(rights.changeRole),
        suspend: await may(rights.suspend),
        erase: await may(rights.erase),
      },
    }
  }),

  save: person.input(onlyId.extend(userForm.shape)).mutation(async ({ ctx, input }) => {
    const one = await changeable(ctx, input.userId, rights.update)
    if (one.id === ctx.user.id && input.email !== one.email) {
      fieldErrors({ email: 'To change your own address, use "Edit profile" in your settings. It asks for your password.' })
    }
    await changeDetails(ctx, one, input)
  }),

  saveFields: person.input(onlyId.extend(detailsForm.shape)).mutation(async ({ ctx, input }) => {
    const { id } = await changeable(ctx, input.userId, rights.update)
    const fields = await editableFields(ctx)
    const problems = await answerProblems(ctx, fields, input.custom, { strict: false, userId: id })
    if (Object.keys(problems).length > 0) fieldErrors(problems)
    await inTransaction(ctx, async (ctx) => {
      await saveAnswers(ctx, id, fields, input.custom)
      await audit(ctx, 'user.updated', { subject: ['user', id] })
    })
  }),

  changeRole: person.input(onlyId.extend(roleForm.shape)).mutation(async ({ ctx, input }) => {
    await changeRole(ctx, await changeable(ctx, input.userId, rights.changeRole), input.role)
  }),

  suspend: person.input(onlyId).mutation(async ({ ctx, input }) => {
    await suspend(ctx, await changeable(ctx, input.userId, rights.suspend))
  }),

  reinstate: person.input(onlyId).mutation(async ({ ctx, input }) => {
    await reinstate(ctx, await changeable(ctx, input.userId, rights.suspend))
  }),

  erase: person.input(onlyId).mutation(async ({ ctx, input }) => {
    await eraseAccount(ctx, (await changeable(ctx, input.userId, rights.erase)).id)
  }),

  /** Somebody who never joined gets the invitation again. */
  passwordLink: person.input(onlyId).mutation(async ({ ctx, input }) => {
    const one = await changeable(ctx, input.userId, rights.resetSignIn)
    if (one.suspended_at) refuse()
    await sendPasswordLink(ctx, one)
  }),

  forcePassword: person.input(onlyId).mutation(async ({ ctx, input }) => {
    const { id } = await changeable(ctx, input.userId, rights.resetSignIn)
    await inTransaction(ctx, async (ctx) => {
      await askNewPassword(ctx, [id])
      await audit(ctx, 'user.password_change_forced', { subject: ['user', id] })
    })
  }),

  resetTwoStep: person.input(onlyId).mutation(async ({ ctx, input }) => {
    await resetTwoStep(ctx, (await changeable(ctx, input.userId, rights.resetSignIn)).id)
  }),

  resendInvitation: person.input(onlyId).mutation(async ({ ctx, input }) => {
    const one = await changeable(ctx, input.userId, rights.update)
    if (one.email_verified_at || one.suspended_at) refuse()
    await sendInvitation(ctx, one.id)
  }),
})
