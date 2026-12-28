import { type Expression, type ExpressionBuilder, type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import {
  type CourseRoleName,
  courseRoles,
  type EnrolAs,
  type EnrolmentState,
  type enrolmentForm,
  enrolmentMethods,
  enrolmentStates,
  type MethodType,
  type manyEnrolmentsForm,
  maxEmails,
  type ParticipantFilters,
  perPage,
  showAll,
} from '../../../shared/people.ts'
import type { Course } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import type { Cell } from '../../core/download.ts'
import { conflict, fieldErrors, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { addMembers, courseChoices, type Group, groupsOf, inOrder, limitCourse, removeMembers, shownGroups } from '../../core/groups.ts'
import { bulkMessage } from '../../core/notify.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { time } from '../../core/time.ts'
import type { DB } from '../../db/types.ts'
import { claimsAddress } from '../../rights/enrolment.ts'
import { allow, enrolment as enrolmentRights, isYes, course as rights } from '../../rights/index.ts'
import { changeEnrolment, changeRole, type Enrolment, endEnrolments, enrol } from './enrolments.ts'
import { rolesToGive } from './methods.ts'

/** The list of people in a course, and what staff do with them. Callers ask for the right to the course first. */

type Eb = ExpressionBuilder<DB, 'enrolments' | 'users'>
type Condition = Expression<SqlBool>

/** Staff see everyone who is listed. Classmates see who is in the course now, not who was suspended. */
async function listed(ctx: Context, course: Course) {
  const staff = isYes(await rights.viewParticipants(ctx, course))
  const query = ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .where('enrolments.course_id', '=', course.id)
    .where('enrolments.ended_at', 'is', null)
    .where(await limitCourse(ctx, course, 'enrolments.user_id'))
    .$if(!staff, (all) => all.where(isCurrent()))
  return { staff, query }
}

/** % stands for any characters and _ for one, as people know it from other lists. A backslash in front makes them ordinary. */
const like = (column: 'name' | 'email', word: string): Condition => sql`${sql.ref(`users.${column}`)} ilike ${`%${word.endsWith('\\') ? `${word}\\` : word}%`} escape ${'\\'}`

/** Without accents, so "Élodie" stands under E. */
const initial = (word: Expression<string>, letter: string): Condition => sql`translate(upper(left(normalize(${word}, NFKD), 1)), 'ØŁĐÆŒÞ', 'OLDAOT') = ${letter}`

const inGroup = (course: Course, groupId?: number): Condition => sql`exists (
  select from group_members join groups on groups.id = group_members.group_id
  where group_members.user_id = enrolments.user_id and groups.course_id = ${course.id} ${groupId === undefined ? sql`` : sql`and groups.id = ${groupId}`})`

/** What the filters ask for. Those of staff count for nothing in the list of a student, who could guess with them what the list hides. */
function conditions(course: Course, filters: ParticipantFilters, staff: boolean, choices: Group[]) {
  return (e: Eb): Condition => {
    const { role, status, method, group, inactive } = filters
    const words = filters.search.trim().split(/\s+/).filter(Boolean)
    const all: Condition[] = []
    // Every word, in any order.
    if (words.length > 0) all.push(e.and(words.map((word) => (staff ? e.or([like('name', word), like('email', word)]) : like('name', word)))))
    if (role) all.push(e('enrolments.role', '=', role))
    if (staff) {
      if (method) all.push(e('enrolments.method', '=', method))
      if (status === 'active') all.push(isCurrent())
      if (status === 'suspended') all.push(e('enrolments.status', '=', 'suspended'))
      if (status === 'not_current') all.push(e.and([e('enrolments.status', '=', 'active'), e.not(isCurrent())]))
      if (group === 'none') all.push(e.not(inGroup(course)))
      else if (group) all.push(choices.some((one) => one.id === Number(group)) ? inGroup(course, Number(group)) : e.lit(false))
      if (inactive) {
        const since = new Date(Date.now() - inactive * 86_400_000)
        all.push(e.or([e('enrolments.last_accessed_at', 'is', null), e('enrolments.last_accessed_at', '<', since)]))
      }
    }
    const { first, last } = filters
    return e.and([
      ...(all.length > 0 ? [filters.match === 'any' ? e.or(all) : e.and(all)] : []),
      ...(first ? [initial(sql`trim(users.name)`, first)] : []),
      ...(last ? [initial(sql`regexp_replace(trim(users.name), '^.* ', '')`, last)] : []),
    ])
  }
}

type Order = { sort: 'name' | 'email' | 'last_accessed_at'; dir: 'asc' | 'desc'; page: number; everyone: boolean }

export async function readParticipants(ctx: Context, course: Course, filters: ParticipantFilters, { sort, dir, page, everyone }: Order) {
  const [{ staff, query }, canEdit, grantable, choices] = await Promise.all([
    listed(ctx, course),
    rights.update(ctx, course).then(isYes),
    rolesToGive(ctx, course),
    courseChoices(ctx, course),
  ])
  const matching = query.where(conditions(course, filters, staff, choices))
  // An order tells as much as the column itself, so classmates get the names in order, whatever they ask for.
  const by = staff ? sort : 'name'
  const size = everyone ? showAll : perPage
  const [{ total }, rows] = await Promise.all([
    matching.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    matching
      .select([
        'enrolments.id',
        'enrolments.user_id',
        'enrolments.role',
        'enrolments.status',
        'enrolments.last_accessed_at',
        'users.name',
        'users.email',
        'users.avatar_file_id',
        'users.suspended_at',
        'users.email_verified_at',
        'users.first_login_at',
      ])
      .select(isCurrent().as('current'))
      // Who never came is the longest away.
      .$if(by === 'last_accessed_at', (all) => all.orderBy('enrolments.last_accessed_at', (order) => (dir === 'asc' ? order.asc().nullsFirst() : order.desc().nullsLast())))
      .$if(by !== 'last_accessed_at', (all) => all.orderBy(by === 'email' ? 'users.email' : 'users.name', dir))
      .orderBy('enrolments.id')
      .limit(size)
      .offset((page - 1) * size)
      .execute(),
  ])
  const groups = await groupsShown(
    ctx,
    course,
    rows.map((row) => row.user_id),
  )

  return {
    course: { id: course.id, title: course.title, code: course.code, hasStart: course.starts_at !== null },
    staff,
    canEdit,
    /** Whom this person may enrol. */
    roles: grantable,
    groups: staff ? choices.map(({ id, name }) => ({ id, name })) : [],
    total: Number(total),
    perPage: size,
    people: rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      picture: row.avatar_file_id === null ? null : files.url({ id: row.avatar_file_id }),
      role: row.role as CourseRoleName,
      groups: (groups.get(row.user_id) ?? []).map((group) => group.name),
      details: staff
        ? {
            email: row.email,
            lastAccess: row.last_accessed_at,
            state: stateOf(row),
            accountSuspended: row.suspended_at !== null,
            /** The roles this person may give them, their own among them. None: not theirs to change. */
            roles: grantable.includes(row.role as CourseRoleName) ? grantable.filter((role) => role === row.role || role === 'student' || !claimsAddress(row)) : [],
          }
        : null,
    })),
  }
}

const stateOf = (row: { status: string; current: SqlBool }): EnrolmentState => (row.status === 'suspended' ? 'suspended' : row.current ? 'active' : 'not_current')

/** The groups of these people that the reader may know of, by person. */
async function groupsShown(ctx: Context, course: Course, userIds: number[]): Promise<Map<number, Group[]>> {
  const rows = await ctx.db
    .selectFrom('group_members')
    .innerJoin('groups', 'groups.id', 'group_members.group_id')
    .selectAll('groups')
    .select('group_members.user_id')
    .where('groups.course_id', '=', course.id)
    .where('group_members.user_id', '=', oneOf(userIds))
    .execute()
  const me = ctx.user?.id ?? 0
  // What may be known does not depend on the person, except on oneself.
  const [ofOthers, ofMe] = await Promise.all([shownGroups(ctx, course, rows, 0), shownGroups(ctx, course, rows, me)])
  const [others, mine] = [new Set(ofOthers), new Set(ofMe)]
  const people = Map.groupBy(
    rows.filter((row) => (row.user_id === me ? mine : others).has(row)),
    (row) => row.user_id,
  )
  return new Map([...people].map(([id, groups]) => [id, inOrder(groups)]))
}

/** "Select all": of everyone who matches, whatever the page shows. */
export async function matchingIds(ctx: Context, course: Course, filters: ParticipantFilters): Promise<number[]> {
  const [{ staff, query }, choices] = await Promise.all([listed(ctx, course), courseChoices(ctx, course)])
  const rows = await query
    .where(conditions(course, filters, staff, choices))
    .select('enrolments.id')
    .orderBy('enrolments.id')
    .execute()
  return rows.map((row) => row.id)
}

/** The ticked rows, looked up in the list that this person may see, so ids from elsewhere fall away. */
async function chosen(ctx: Context, course: Course, ids: number[]) {
  const { query } = await listed(ctx, course)
  const rows = await query
    .where('enrolments.id', '=', oneOf(ids))
    .select([
      'enrolments.id',
      'enrolments.user_id',
      'enrolments.course_id',
      'enrolments.role',
      'enrolments.method',
      'enrolments.status',
      'enrolments.starts_at',
      'enrolments.ends_at',
      'enrolments.last_accessed_at',
      'users.name',
      'users.email',
    ])
    .select(isCurrent().as('current'))
    .orderBy('users.name')
    .orderBy('enrolments.id')
    .execute()
  if (rows.length === 0) conflict('Select at least one person first.')
  return rows
}

export async function participantTable(ctx: Context, course: Course, ids: number[]): Promise<{ head: string[]; rows: Cell[][] }> {
  const people = await chosen(ctx, course, ids)
  const groups = await groupsShown(
    ctx,
    course,
    people.map((row) => row.user_id),
  )
  const rows = await Promise.all(
    people.map(async (row) => [
      row.name,
      row.email,
      courseRoles[row.role as CourseRoleName],
      (groups.get(row.user_id) ?? []).map((group) => group.name).join(', '),
      (await time.show(ctx, row.last_accessed_at)) || 'Never',
      enrolmentStates[stateOf(row)],
    ]),
  )
  return { head: ['Name', 'Email', 'Role', 'Groups', 'Last access to course', 'Status'], rows }
}

/** Gives the number of people who get it. */
export async function messageSelected(ctx: Context, course: Course, ids: number[], text: string): Promise<number> {
  const people = await chosen(ctx, course, ids)
  return bulkMessage(
    ctx,
    course,
    people.map((row) => row.user_id),
    text,
  )
}

type Chosen = Awaited<ReturnType<typeof chosen>>[number]

/** Who can be changed, and the names of the others. People of a cohort come and go with the cohort. */
async function changeable(ctx: Context, course: Course, ids: number[]): Promise<{ rows: Chosen[]; skipped: string[] }> {
  const rows = await chosen(ctx, course, ids)
  const answers = await Promise.all(rows.map((row) => enrolmentRights.end(ctx, row)))
  const mine = rows.filter((row, i) => row.method !== 'cohort' && answers[i] === 'yes')
  return { rows: mine, skipped: rows.filter((row) => !mine.includes(row)).map((row) => row.name) }
}

const endsTooSoon = (starts: Date | null, ends: Date | null): boolean => starts !== null && ends !== null && ends <= starts

async function dates(ctx: Context, form: { starts_at?: string | null; ends_at?: string | null }) {
  const starts_at = await time.toUtc(ctx, form.starts_at ?? null, 'starts_at')
  const ends_at = await time.toUtc(ctx, form.ends_at ?? null, 'ends_at')
  if (endsTooSoon(starts_at, ends_at)) fieldErrors({ ends_at: 'The end must be after the start.' })
  return { starts_at, ends_at }
}

export async function changeSelected(ctx: Context, course: Course, ids: number[], form: z.output<typeof manyEnrolmentsForm>) {
  const given = await dates(ctx, { starts_at: form.change_starts ? form.starts_at : null, ends_at: form.change_ends ? form.ends_at : null })
  return inTransaction(ctx, async (ctx) => {
    const { rows, skipped } = await changeable(ctx, course, ids)
    const changes = rows.map((row) => ({
      row,
      to: {
        status: form.status || row.status,
        starts_at: form.change_starts ? given.starts_at : row.starts_at,
        ends_at: form.change_ends ? given.ends_at : row.ends_at,
      },
    }))
    // One new date can clash with the other date that somebody already has.
    if ((form.change_starts || form.change_ends) && changes.some(({ to }) => endsTooSoon(to.starts_at, to.ends_at))) {
      fieldErrors({ [form.change_ends ? 'ends_at' : 'starts_at']: 'Some of these people would then end before they start. Change both dates.' })
    }
    for (const { row, to } of changes) await changeEnrolment(ctx, row, to)
    return { done: rows.length, skipped }
  })
}

export async function endSelected(ctx: Context, course: Course, ids: number[]) {
  return inTransaction(ctx, async (ctx) => {
    const { rows, skipped } = await changeable(ctx, course, ids)
    await endEnrolments(
      ctx,
      course.id,
      rows.map((row) => row.id),
    )
    return { done: rows.length, skipped }
  })
}

/* One person */

const findEnrolment = async (ctx: Context, course: Course, id: number): Promise<Enrolment & { name: string }> =>
  found(
    await ctx.db
      .selectFrom('enrolments')
      .innerJoin('users', 'users.id', 'enrolments.user_id')
      .selectAll('enrolments')
      .select('users.name')
      .where('enrolments.id', '=', id)
      .where('enrolments.course_id', '=', course.id)
      .where('enrolments.ended_at', 'is', null)
      .executeTakeFirst(),
  )

async function openEnrolment(ctx: Context, course: Course, id: number) {
  const enrolment = await findEnrolment(ctx, course, id)
  allow(await enrolmentRights.end(ctx, enrolment))
  return enrolment
}

async function openToChange(ctx: Context, course: Course, id: number) {
  const enrolment = await openEnrolment(ctx, course, id)
  if (enrolment.method === 'cohort') conflict(cohortText)
  return enrolment
}
const cohortText = 'This person is here through a cohort. When they are taken out of the cohort, their enrolment is suspended.'

export async function readEnrolment(ctx: Context, course: Course, id: number) {
  const enrolment = await openEnrolment(ctx, course, id)
  const [method, by] = await Promise.all([
    ctx.db.selectFrom('enrolment_methods').select('name').where('id', '=', enrolment.method_id).executeTakeFirst(),
    ctx.db.selectFrom('users').select('name').where('id', '=', enrolment.enrolled_by).executeTakeFirst(),
  ])
  return {
    name: enrolment.name,
    /** Why it cannot be changed here. */
    fixed: enrolment.method === 'cohort' ? cohortText : null,
    method: method?.name || enrolmentMethods[enrolment.method as MethodType],
    enrolledAt: enrolment.created_at,
    enrolledBy: by?.name ?? null,
    status: enrolment.status as 'active' | 'suspended',
    starts_at: await time.forInput(ctx, enrolment.starts_at),
    ends_at: await time.forInput(ctx, enrolment.ends_at),
  }
}

export async function saveEnrolment(ctx: Context, course: Course, id: number, form: z.output<typeof enrolmentForm>): Promise<void> {
  const enrolment = await openToChange(ctx, course, id)
  const given = await dates(ctx, form)
  // The field shows whole minutes. A date that nobody touched stays as it is, or its seconds would go and it would count as changed.
  const kept = async (name: 'starts_at' | 'ends_at') => ((form[name] ?? '') === (await time.forInput(ctx, enrolment[name])) ? enrolment[name] : given[name])
  await changeEnrolment(ctx, enrolment, { status: form.status, starts_at: await kept('starts_at'), ends_at: await kept('ends_at') })
}

export async function giveRole(ctx: Context, course: Course, id: number, role: CourseRoleName): Promise<void> {
  const enrolment = await findEnrolment(ctx, course, id)
  allow(await enrolmentRights.update(ctx, enrolment, role))
  await changeRole(ctx, enrolment, role)
}

export async function endOne(ctx: Context, course: Course, id: number): Promise<{ name: string }> {
  const { name } = await openToChange(ctx, course, id)
  await endEnrolments(ctx, course.id, [id])
  return { name }
}

export async function readGroups(ctx: Context, course: Course, id: number) {
  const { name, user_id } = await findEnrolment(ctx, course, id)
  const [groups, own] = await Promise.all([courseChoices(ctx, course), groupsOf(ctx, user_id, course.id)])
  return { name, groups: groups.map(({ id, name }) => ({ id, name })), member: own.map((group) => group.id) }
}

/** Ids of groups elsewhere count for nothing. */
export async function saveGroups(ctx: Context, course: Course, id: number, wanted: number[]): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const { user_id } = await findEnrolment(ctx, course, id)
    const [groups, own] = await Promise.all([courseChoices(ctx, course), groupsOf(ctx, user_id, course.id)])
    for (const group of groups) {
      const [is, shall] = [own.some((one) => one.id === group.id), wanted.includes(group.id)]
      if (shall && !is) await addMembers(ctx, group, [user_id])
      if (is && !shall) await removeMembers(ctx, group, [user_id])
    }
  })
}

/* Enrolling */

/** People with a working account that is surely theirs: they confirmed the address, or were invited and have not been here yet. */
const accounts = (ctx: Context) =>
  ctx.db
    .selectFrom('users')
    .where('users.suspended_at', 'is', null)
    .where('users.erased_at', 'is', null)
    .where((e) => e.or([e('users.email_verified_at', 'is not', null), e('users.first_login_at', 'is', null)]))

/** People to choose from: not in the course yet, and every word is in the name or the address. */
export async function searchPeople(ctx: Context, course: Course, text: string) {
  let query = accounts(ctx).where((e) =>
    e.not(
      e.exists(
        e
          .selectFrom('enrolments')
          .select('enrolments.id')
          .where('enrolments.course_id', '=', course.id)
          .where('enrolments.ended_at', 'is', null)
          .whereRef('enrolments.user_id', '=', 'users.id'),
      ),
    ),
  )
  for (const word of text.trim().split(/\s+/)) {
    query = query.where((e) => e.or([contains<'users'>('users.name', word)(e), contains<'users'>('users.email', word)(e)]))
  }
  return query.select(['users.id', 'users.name', 'users.email']).orderBy('users.name').orderBy('users.id').limit(20).execute()
}

async function period(ctx: Context, course: Course, { starts_from, duration, unit }: EnrolAs): Promise<{ startsAt: Date | null; endsAt: Date | null }> {
  const startsAt = starts_from === 'today' ? await time.toUtc(ctx, (await time.forInput(ctx, new Date())).slice(0, 10)) : starts_from === 'course' ? course.starts_at : null
  const days = (duration ?? 0) * (unit === 'weeks' ? 7 : 1)
  return { startsAt, endsAt: days ? new Date((startsAt ?? new Date()).getTime() + days * 86_400_000) : null }
}

/** Gives the number of people who came in. */
export async function enrolChosen(ctx: Context, course: Course, form: EnrolAs & { people: number[] }): Promise<number> {
  allow(await enrolmentRights.create(ctx, course, form.role))
  const people = await accounts(ctx).select('users.id').where('users.id', '=', oneOf(form.people)).orderBy('users.id').execute()
  const ids = people.map((person) => person.id)
  return (await enrol(ctx, course, ids, form.role, await period(ctx, course, form))).length
}

export async function enrolAddresses(ctx: Context, course: Course, form: EnrolAs & { emails: string }) {
  allow(await enrolmentRights.create(ctx, course, form.role))
  const emails = [
    ...new Set(
      form.emails
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    ),
  ]
  if (emails.length > maxEmails) fieldErrors({ emails: `Add up to ${maxEmails} addresses at a time.` })
  const people = emails.length > 0 ? await accounts(ctx).select(['users.id', 'users.email']).where('users.email', 'in', emails).orderBy('users.id').execute() : []
  const ids = people.map((person) => person.id)
  const added = new Set(await enrol(ctx, course, ids, form.role, await period(ctx, course, form)))
  const known = new Map(people.map((person) => [person.email, person.id]))
  return {
    added: emails.filter((email) => added.has(known.get(email) ?? 0)),
    already: emails.filter((email) => known.has(email) && !added.has(known.get(email) ?? 0)),
    unknown: emails.filter((email) => !known.has(email)),
  }
}
