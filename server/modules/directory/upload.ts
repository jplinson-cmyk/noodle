import { readFile, rm } from 'node:fs/promises'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { type Answers, emailField } from '../../../shared/accounts.ts'
import { type RowCounts, type SiteRole, siteRoles, type UploadRow, uploadForm } from '../../../shared/directory.ts'
import { isTimeZone } from '../../../shared/time.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { cell, line, plain } from '../../core/csv.ts'
import { FieldErrors, fieldErrors, refuse } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { log } from '../../core/log.ts'
import { decrypt, encrypt } from '../../core/secret.ts'
import { ofFile } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, isAdmin, isYes, user as rights } from '../../rights/index.ts'
import { isAllowedDomain } from '../accounts/addresses.ts'
import { allFields, answerProblems, editableFields, type Field, saveAnswers } from '../accounts/custom-fields.ts'
import { invite } from '../accounts/invite.ts'
import { accountsWith, changeDetails, changeRole, claimsAddress, createAccount, type Person, personOf, reinstate, suspend } from './accounts.ts'
import { addToCohort, cohortNames, cohortOf } from './cohorts.ts'
import { rolesToGive } from './users.ts'

/**
 * Accounts from a CSV file. The first row names the columns: email and name (or firstname and lastname), and if wanted
 * role, timezone, cohort, suspended and profile_field_SHORTNAME. The file never holds passwords. The page first asks what
 * would happen, and then lets a few rows at a time be done, so it can show how far it is.
 */

const columns = ['email', 'name', 'firstname', 'lastname', 'role', 'timezone', 'cohort', 'suspended']
const custom = 'profile_field_'
const maxRows = 5000
/** Making an account hashes a password, slowly on purpose, so this many fit into one request. */
const batch = 10

type Form = z.infer<typeof uploadForm>
type FileRow = { line: number; values: Record<string, string>; problems: string[] }
/** What a row that is right will change. */
type Change = { name?: string; role?: SiteRole; timezone?: string; cohort?: number; suspended?: boolean; custom: Answers }
type Judged = UploadRow & { account: Person | undefined; change: Change }

const wrongFile = (message: string) => fieldErrors({ file: message })

/** Like readCsv of the core, but with this separator, and empty rows stay, so that the numbers of the lines are right. */
function* rowsIn(text: string, separator: string): Generator<string[]> {
  const cells = new RegExp(`(?:"([^"]*(?:""[^"]*)*)"?)?([^${separator}\\r\\n]*)(${separator}|\\r\\n|[\\r\\n]|$)`, 'g')
  let row: string[] = []
  for (const [, quoted = '', rest, end] of text.matchAll(cells)) {
    row.push(quoted.replaceAll('""', '"') + rest)
    if (end === separator) continue
    yield row
    row = []
    if (end === '') return
  }
}

async function readPeople(ctx: Context, path: string, separator: string): Promise<FileRow[]> {
  const fields = await allFields(ctx)
  const rows = rowsIn(ofFile(await readFile(onDisk(path))).replace(/^\ufeff/, ''), separator)
  const head = ((rows.next().value as string[] | undefined) ?? []).map((name) => name.trim().toLowerCase())
  if (!head.includes('email')) wrongFile('The first row must name the columns, and one of them must be "email". Check the separator too.')
  const known = new Set([...columns, ...fields.map((field) => custom + field.shortname)])
  const unknown = head.filter((name) => !known.has(name))
  if (unknown.length > 0) wrongFile(`Unknown columns: ${unknown.map((name) => `"${name.length > 40 ? `${name.slice(0, 40)}...` : name}"`).join(', ')}.`)
  if (new Set(head).size < head.length) wrongFile('A column appears twice in the first row.')

  /** 'email ann@example.com' => the line where it stands first. */
  const seen = new Map<string, number>()
  const isFirst = (key: string, line: number) => seen.get(key) === line || (!seen.has(key) && !!seen.set(key, line))
  const people: FileRow[] = []
  let line = 1
  for (const row of rows) {
    line++
    // The quote that a downloaded file has in front of a possible formula goes away again.
    const cells = row.map((text) => plain(text, separator).trim())
    if (cells.every((text) => text === '')) continue
    if (people.length === maxRows) wrongFile(`Use at most ${maxRows} rows in one file.`)
    const values: Record<string, string> = Object.fromEntries(head.map((name, i) => [name, cells[i] ?? '']))
    const email = (values.email ?? '').toLowerCase()
    const problems: string[] = []
    if (!isFirst(`email ${email}`, line)) problems.push(`This address is already used on line ${seen.get(`email ${email}`)}.`)
    for (const { shortname, name } of fields.filter((field) => field.unique_values)) {
      const answer = values[custom + shortname]
      const key = `${shortname} ${answer}`
      if (answer && !isFirst(key, line)) problems.push(`${name}: this answer is already used on line ${seen.get(key)}.`)
    }
    people.push({ line, values: { ...values, email }, problems })
  }
  if (people.length === 0) wrongFile('The file has no people in it.')
  return people
}

/** What would happen to these rows. Changes nothing. */
async function judge(ctx: PersonContext, rows: FileRow[], form: Form): Promise<Judged[]> {
  const accounts = new Map(
    (
      await accountsWith(
        ctx,
        rows.map((row) => row.values.email as string),
      )
    ).map((account) => [account.email, account]),
  )
  const cohorts = await ctx.db.selectFrom('cohorts').select(['id', 'name', 'code']).orderBy('id').execute()
  const fields = await allFields(ctx)
  const taken = await takenAnswers(ctx, fields, rows)
  const mine = new Set((await editableFields(ctx)).map((field) => field.shortname))

  return Promise.all(
    rows.map(async ({ line, values, problems: twice }): Promise<Judged> => {
      // An empty cell leaves what is there.
      const has = (column: string) => values[column] || undefined
      const email = values.email as string
      const account = accounts.get(email)
      const name = has('name') ?? [has('firstname'), has('lastname')].filter(Boolean).join(' ')
      const answers = Object.fromEntries(fields.flatMap(({ shortname }) => (has(custom + shortname) ? [[shortname, has(custom + shortname) as string]] : [])))
      const answered = fields.filter((field) => field.shortname in answers)
      const cohort = cohorts.find((one) => has('cohort') !== undefined && (one.code === has('cohort') || one.name === has('cohort')))
      const result = { line, email, name: name || (account?.name ?? ''), account, change: { custom: answers } }

      if (account && form.mode === 'add') return { ...result, action: 'skip', problems: ['Already has an account.'] }
      if (!account && form.mode === 'update') return { ...result, action: 'skip', problems: ['Has no account.'] }

      const problems = [...twice]
      const address = emailField.safeParse(email)
      if (!address.success) problems.unshift(address.error.issues[0]?.message ?? '')
      else if (!account && !(await isAllowedDomain(ctx, email))) problems.push('Addresses at this email domain cannot be used on this site.')
      if (!account && name === '') problems.push('The name is missing.')
      if (name.length > 255) problems.push('The name is too long. Use at most 255 characters.')
      const [role, zone, suspended] = [has('role'), has('timezone'), has('suspended')]
      if (role !== undefined && !Object.hasOwn(siteRoles, role)) problems.push(`There is no role called "${role}".`)
      if (zone !== undefined && !isTimeZone(zone)) problems.push(`There is no time zone called "${zone}".`)
      if (suspended !== undefined && !/^[01]$/.test(suspended)) problems.push('Use 0 or 1 in the column suspended.')
      if (has('cohort') !== undefined && !cohort) problems.push(`There is no cohort called "${has('cohort')}".`)
      // Whether an answer is taken was read for all rows at once.
      const plainFields = answered.map((field) => ({ ...field, unique_values: false }))
      const wrong = await answerProblems(ctx, plainFields, answers, { strict: false, userId: account?.id ?? null })
      for (const field of answered) {
        const answer = answers[field.shortname] as string
        // The forms can only send these; a cell can say anything, and "yes" would take a tick away.
        if (field.type === 'checkbox' && !/^[01]$/.test(answer)) problems.push(`${field.name}: Use 0 or 1.`)
        if (field.type === 'textarea' && answer.length > 5000) problems.push(`${field.name}: Use at most 5000 characters.`)
        const problem = wrong[`custom.${field.shortname}`]
        if (problem) problems.push(`${field.name}: ${problem}`)
        const owner = field.unique_values ? taken.get(`${field.id} ${answer}`) : undefined
        if (owner !== undefined && owner !== account?.id) problems.push(`${field.name}: Somebody else already has this answer.`)
      }

      const change: Change = {
        custom: answers,
        ...(name !== '' && { name }),
        ...(zone !== undefined && { timezone: zone }),
        ...(cohort && { cohort: cohort.id }),
        ...(role !== undefined && role !== account?.site_role && { role: role as SiteRole }),
        ...(suspended !== undefined && (suspended === '1') !== Boolean(account?.suspended_at) && { suspended: suspended === '1' }),
      }
      if (problems.length === 0) problems.push(...(await refusals(ctx, account, change, form, mine)))
      return problems.length > 0 ? { ...result, action: 'error', problems } : { ...result, change, action: account ? 'update' : 'add', problems }
    }),
  )
}

/** Which of the answers in these rows somebody has already, in fields where every answer is different: 'field answer' => whose. */
async function takenAnswers(ctx: Context, fields: Field[], rows: FileRow[]): Promise<Map<string, number>> {
  const unique = fields.filter((field) => field.unique_values)
  const answers = [...new Set(unique.flatMap((field) => rows.map((row) => row.values[custom + field.shortname] ?? '')))].filter(Boolean)
  if (answers.length === 0) return new Map()
  const found = await ctx.db
    .selectFrom('profile_values')
    .select(['profile_field_id', 'user_id', 'value'])
    .where(
      'profile_field_id',
      'in',
      unique.map((field) => field.id),
    )
    .where('value', 'in', answers)
    .execute()
  return new Map(found.map((one) => [`${one.profile_field_id} ${one.value}`, one.user_id]))
}

/** What the person who uploads may not do to this account. */
async function refusals(ctx: PersonContext, account: Person | undefined, change: Change, form: Form, mine: Set<string>): Promise<string[]> {
  const no = ['You may not give or change this role or account.']
  if (!account) {
    const mayAdd = isYes(await rights.create(ctx, change.role ?? form.role)) && (!change.suspended || isAdmin(ctx.user))
    return mayAdd ? [] : no
  }
  if (account.erased_at !== null || !isYes(await rights.update(ctx, account))) return no
  if (change.role !== undefined && !isYes(await rights.changeRole(ctx, account))) return no
  if (change.suspended !== undefined && !isYes(await rights.suspend(ctx, account))) return no
  // The only account a manager can change is their own, and there locked and hidden fields are not theirs to fill in.
  if (Object.keys(change.custom).some((shortname) => !mine.has(shortname))) return no
  if (claimsAddress(account) && ((change.role ?? 'member') !== 'member' || change.cohort !== undefined || form.cohort_id !== null)) {
    return ['This person has not confirmed their email address yet, so they cannot get a role or a cohort.']
  }
  return []
}

/** Adds or changes one person. */
const write = (ctx: PersonContext, { account, email, name, change }: Judged, form: Form): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    let id = account?.id
    if (id === undefined) {
      const values = { name, email, site_role: change.role ?? form.role }
      id = await (form.invite ? invite(ctx, values) : createAccount(ctx, values))
    } else if (account) {
      if (change.name !== undefined) await changeDetails(ctx, account, { name: change.name, email })
      if (change.role !== undefined) await changeRole(ctx, account, change.role)
    }
    if (change.timezone !== undefined) await ctx.db.updateTable('users').set({ timezone: change.timezone }).where('id', '=', id).execute()
    await saveAnswers(ctx, id, await allFields(ctx), change.custom)
    for (const cohort of new Set([change.cohort ?? null, form.cohort_id])) if (cohort !== null) await addToCohort(ctx, cohort, [id])
    if (change.suspended !== undefined) await (change.suspended ? suspend : reinstate)(ctx, await personOf(ctx, id))
  })

/** Does these rows, each on its own: one that is broken must not keep the rest from being added. */
async function perform(ctx: PersonContext, rows: FileRow[], form: Form): Promise<Judged[]> {
  const judged = await judge(ctx, rows, form)
  for (const row of judged) {
    if (row.action !== 'add' && row.action !== 'update') continue
    try {
      await write(ctx, row, form)
    } catch (error) {
      const known = error instanceof TRPCError && error.cause instanceof FieldErrors
      if (!known) log.error('A row of an upload of users could not be saved.', { error })
      row.action = 'error'
      row.problems = known ? Object.values((error.cause as FieldErrors).fields) : ['This row could not be saved.']
    }
  }
  return judged
}

/** What was chosen when the file was checked, and how far it is. The browser keeps it, but cannot read or change it. */
type State = { userId: number; form: Form; position: number; counts: RowCounts }

function stateIn(ctx: PersonContext, ticket: string): State {
  let state: State | null = null
  try {
    state = JSON.parse(decrypt(ticket))
  } catch {}
  return state?.userId === ctx.user.id ? state : refuse()
}

const none: RowCounts = { add: 0, update: 0, skip: 0, error: 0 }

function report(judged: Judged[], before: RowCounts) {
  const counts = { ...before }
  for (const { action } of judged) counts[action]++
  const rows: UploadRow[] = judged.map(({ line, email, name, action, problems }) => ({ line, email, name, action, problems }))
  const problems = rows.filter((row) => row.problems.length > 0)
  /** Lines for the file with all problems. */
  const csv = problems.map((row) => `${line([String(row.line), row.email, row.problems.join(' ')].map((text) => cell(text)))}\n`).join('')
  return { counts, rows, problems, csv }
}

export const uploadRouter = router({
  form: person.query(async ({ ctx }) => {
    allow(await rights.create(ctx, 'member'))
    return { roles: await rolesToGive(ctx), cohorts: await cohortNames(ctx), fields: (await allFields(ctx)).map((field) => field.shortname), mayUpdate: isAdmin(ctx.user) }
  }),

  check: person.input(uploadForm).mutation(async ({ ctx, input: form }) => {
    allow(await rights.create(ctx, 'member'))
    if (!isYes(await rights.create(ctx, form.role))) fieldErrors({ role: 'You cannot give this role.' })
    if (form.cohort_id !== null) await cohortOf(ctx, form.cohort_id)
    const { path } = await opened(ctx, form.file ?? '', { only: ['csv', 'txt'], field: 'file' })
    const people = await readPeople(ctx, path, form.separator)
    const { counts, rows, problems, csv } = report(await judge(ctx, people, form), none)
    const state: State = { userId: ctx.user.id, form, position: 0, counts: none }
    return { total: people.length, counts, rows: rows.slice(0, 10), problems: problems.slice(0, 100), csv, ticket: encrypt(JSON.stringify(state)) }
  }),

  /** Does the next rows. The page calls this with the newest ticket until there is none. */
  next: person.input(z.object({ ticket: z.string().max(20_000) })).mutation(async ({ ctx, input }) => {
    allow(await rights.create(ctx, 'member'))
    const { form, position, counts: before } = stateIn(ctx, input.ticket)
    const finish = async (counts: RowCounts, stopped: boolean) => {
      await audit(ctx, 'users.uploaded', { data: { ...counts, stopped } })
      const { path } = await opened(ctx, form.file ?? '')
      await rm(onDisk(path), { force: true })
    }
    try {
      if (form.cohort_id !== null) await cohortOf(ctx, form.cohort_id)
      const { path } = await opened(ctx, form.file ?? '')
      const people = await readPeople(ctx, path, form.separator)
      const { counts, problems, csv } = report(await perform(ctx, people.slice(position, position + batch), form), before)
      const done = Math.min(position + batch, people.length)
      const state: State = { userId: ctx.user.id, form, position: done, counts }
      if (done === people.length) await finish(counts, false)
      return { done, counts, problems, csv, stopped: false, ticket: done < people.length ? encrypt(JSON.stringify(state)) : null }
    } catch (error) {
      // The file or the cohort is gone. With the same ticket the page would ask for the same rows for ever.
      log.error('An upload of users stopped.', { error })
      await finish(before, true).catch(() => {})
      return { done: position, counts: before, problems: [], csv: '', stopped: true, ticket: null }
    }
  }),
})
