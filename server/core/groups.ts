import { type Expression, type Selectable, type SqlBool, sql } from 'kysely'
import type { GroupMode, GroupVisibility } from '../../shared/course.ts'
import type { DB } from '../db/types.ts'
import { findCourse } from '../rights/facts.ts'
import { type CourseRow, canTeach, ownGroupsOnly } from '../rights/roles.ts'
import type { Activity, Course } from './activities.ts'
import { audit } from './audit.ts'
import { forget } from './availability.ts'
import { type Context, inTransaction, once } from './context.ts'
import { found, missing } from './errors.ts'
import { emit } from './module.ts'
import { encrypt } from './secret.ts'
import { isCurrent, oneOf } from './standing.ts'

/**
 * Who works with whom, and the only writer of groups and groupings. Callers ask for the right first.
 *
 * No groups: everyone together. Separate: people see only their own groups. Visible: people work in their own group and
 * may read the others. Teachers reach every group; an assistant in a course with separate groups reaches only the groups
 * they belong to. The reader is always ctx.user.
 */
export type Group = Selectable<DB['groups']>
export type Grouping = Selectable<DB['groupings']>
type GroupedActivity = Pick<Activity, 'course_id' | 'group_mode' | 'grouping_id'>

const byName = new Intl.Collator('en', { numeric: true })
export const inOrder = <Named extends { name: string }>(groups: Named[]): Named[] => groups.toSorted((a, b) => byName.compare(a.name, b.name))

/** The mode in force: the course decides when it forces one. */
export const groupMode = (activity: Pick<Activity, 'group_mode'>, course: Pick<Course, 'group_mode' | 'group_mode_forced'>): GroupMode =>
  (course.group_mode_forced ? course.group_mode : activity.group_mode) as GroupMode

/** The groups this person belongs to in this course. */
export const groupsOf = async (ctx: Context, userId: number, courseId: number): Promise<Group[]> =>
  inOrder(
    await ctx.db
      .selectFrom('groups')
      .selectAll()
      .where('course_id', '=', courseId)
      .where('id', 'in', (eb) => eb.selectFrom('group_members').select('group_id').where('user_id', '=', userId))
      .execute(),
  )

/** The groups an activity works with: those of its grouping, or all groups of the course. */
export async function groupsIn(ctx: Context, activity: Pick<GroupedActivity, 'course_id' | 'grouping_id'>): Promise<Group[]> {
  const groups = ctx.db.selectFrom('groups').selectAll().where('course_id', '=', activity.course_id)
  const { grouping_id } = activity
  if (grouping_id === null) return inOrder(await groups.execute())
  return inOrder(await groups.where('id', 'in', (eb) => eb.selectFrom('grouping_groups').select('group_id').where('grouping_id', '=', grouping_id)).execute())
}

/** This person's own groups in this activity. */
export async function mine(ctx: Context, activity: Pick<GroupedActivity, 'course_id' | 'grouping_id'>, userId: number): Promise<Group[]> {
  const own = await groupsOf(ctx, userId, activity.course_id)
  if (activity.grouping_id === null || own.length === 0) return own
  const inside = new Set((await groupsIn(ctx, activity)).map((group) => group.id))
  return own.filter((group) => inside.has(group.id))
}

/** The groups whose work the reader may see here. Null means everyone; an empty list only their own work. */
export async function visibleGroups(ctx: Context, activity: GroupedActivity): Promise<Group[] | null> {
  const course = found(await findCourse(ctx, activity.course_id))
  if (groupMode(activity, course) !== 'separate' || (await canTeach(ctx, course))) return null
  const id = ctx.user?.id
  // A list asks this for every row. The name begins with "rules", so forget() clears it when groups change.
  return id === undefined ? [] : once(ctx, `rules groups ${id} ${activity.course_id} ${activity.grouping_id}`, () => mine(ctx, activity, id))
}

/** What the group menu of an activity offers the reader. */
export async function choices(ctx: Context, activity: GroupedActivity): Promise<Group[]> {
  const course = found(await findCourse(ctx, activity.course_id))
  return groupMode(activity, course) === 'none' ? [] : ((await visibleGroups(ctx, activity)) ?? groupsIn(ctx, activity))
}

/** For <GroupMenu> above a list of people. Null without groups. everyone: with no group chosen the list is not only about their own groups. */
export async function menu(ctx: Context, activity: GroupedActivity) {
  const mode = groupMode(activity, found(await findCourse(ctx, activity.course_id)))
  if (mode === 'none') return null
  const visible = await visibleGroups(ctx, activity)
  return { mode, everyone: visible === null, groups: (visible ?? (await groupsIn(ctx, activity))).map(({ id, name }) => ({ id, name })) }
}

/** `column` holds the id of a person, such as 'submissions.user_id'. */
const isMember = (column: string, groupIds: number[]) => sql<SqlBool>`${sql.ref(column)} in (select user_id from group_members where group_id = ${oneOf(groupIds)})`
const isMemberOrMe = (ctx: Context, column: string, groups: Group[]) =>
  sql<SqlBool>`(${isMember(
    column,
    groups.map((group) => group.id),
  )} or ${sql.ref(column)} = ${ctx.user?.id ?? 0})`
const everyone = sql<SqlBool>`true`

/** For .where(): only rows of people the reader may see here, and of the chosen group if any. A group they cannot choose is a 404. */
export async function limit(ctx: Context, activity: GroupedActivity, column: string, groupId?: number | null): Promise<Expression<SqlBool>> {
  if (groupId != null) {
    if (!(await choices(ctx, activity)).some((group) => group.id === groupId)) missing()
    return isMember(column, [groupId])
  }
  const visible = await visibleGroups(ctx, activity)
  return visible === null ? everyone : isMemberOrMe(ctx, column, visible)
}

/** May the reader see one other person's work here? Ask before opening a single submission, attempt or mark. */
export async function reaches(ctx: Context, activity: GroupedActivity, userId: number): Promise<boolean> {
  const visible = await visibleGroups(ctx, activity)
  if (visible === null || ctx.user?.id === userId) return true
  const shared = await ctx.db
    .selectFrom('group_members')
    .select('id')
    .where('user_id', '=', userId)
    .where('group_id', '=', oneOf(visible.map((group) => group.id)))
    .limit(1)
    .executeTakeFirst()
  return shared !== undefined
}

type GroupedCourse = Pick<CourseRow, 'id' | 'deleted_at' | 'group_mode'>

/** What the group menu of a course report offers the reader. */
export const courseChoices = async (ctx: Context, course: GroupedCourse): Promise<Group[]> =>
  (await ownGroupsOnly(ctx, course)) ? groupsOf(ctx, ctx.user?.id ?? 0, course.id) : groupsIn(ctx, { course_id: course.id, grouping_id: null })

/** limit() for a list of the whole course, such as the participants or a report. A group from elsewhere gives an empty list. */
export async function limitCourse(ctx: Context, course: GroupedCourse, column: string, groupId?: number | null): Promise<Expression<SqlBool>> {
  if (groupId != null) return isMember(column, (await courseChoices(ctx, course)).some((group) => group.id === groupId) ? [groupId] : [])
  return (await ownGroupsOnly(ctx, course)) ? isMemberOrMe(ctx, column, await courseChoices(ctx, course)) : everyone
}

/** Which groups of a person the reader may read about, following each group's membership visibility. */
export async function shownGroups<One extends Pick<Group, 'id' | 'visibility'>>(ctx: Context, course: GroupedCourse, groups: One[], personId: number): Promise<One[]> {
  if (await canTeach(ctx, course)) return groups
  const own = new Set((await groupsOf(ctx, ctx.user?.id ?? 0, course.id)).map((group) => group.id))
  const shown = { all: () => true, members: (id: number) => own.has(id), own: () => ctx.user?.id === personId, none: () => false }
  return groups.filter((group) => shown[group.visibility as GroupVisibility](group.id))
}

/** For .where() on 'enrolments': everyone the reader may know about in these courses. Unlike the participants list it always has the course staff. */
export async function known(ctx: Context, courses: GroupedCourse[]): Promise<Expression<SqlBool>> {
  const limited = await Promise.all(courses.map(async (course) => ((await ownGroupsOnly(ctx, course)) ? [course.id] : [])))
  return sql<SqlBool>`(${isCurrent()} and enrolments.course_id = ${oneOf(courses.map((course) => course.id))} and (
    enrolments.course_id <> all(${limited.flat()}::bigint[]) or enrolments.role <> 'student' or exists (
      select from group_members theirs join groups g on g.id = theirs.group_id join group_members own on own.group_id = g.id
      where theirs.user_id = enrolments.user_id and own.user_id = ${ctx.user?.id ?? 0} and g.course_id = enrolments.course_id)))`
}

/** enrolment_key as people type it. It is stored encrypted. */
export type GroupValues = Partial<Pick<Group, 'name' | 'id_number' | 'description' | 'enrolment_key' | 'messaging' | 'visibility'>>
const stored = (values: GroupValues) => ({ ...values, ...(values.enrolment_key ? { enrolment_key: encrypt(values.enrolment_key) } : {}), updated_at: new Date() })
const log = (ctx: Context, event: string, group: Group, more: Record<string, unknown> = {}) =>
  audit(ctx, event, { subject: event === 'group.deleted' ? undefined : ['group', group.id], courseId: group.course_id, data: { name: group.name, ...more } })

export async function createGroup(ctx: Context, courseId: number, values: GroupValues & { name: string }): Promise<Group> {
  const group = await ctx.db
    .insertInto('groups')
    .values({ ...stored(values), name: values.name, course_id: courseId, created_at: new Date() })
    .returningAll()
    .executeTakeFirstOrThrow()
  await log(ctx, 'group.created', group)
  return group
}

export async function changeGroup(ctx: Context, groupId: number, values: GroupValues): Promise<Group> {
  const group = found(await ctx.db.updateTable('groups').set(stored(values)).where('id', '=', groupId).returningAll().executeTakeFirst())
  await log(ctx, 'group.updated', group)
  return group
}

/** False when something in the course still belongs to the row, which then stays. */
async function deleted(ctx: Context, work: (ctx: Context) => Promise<unknown>): Promise<boolean> {
  try {
    await inTransaction(ctx, work)
    return true
  } catch (error) {
    // A foreign key.
    if ((error as { code?: string }).code === '23503') return false
    throw error
  }
}

/** False when something in the course still belongs to the group, such as work or an override of an assignment. */
export async function deleteGroup(ctx: Context, group: Group): Promise<boolean> {
  return deleted(ctx, async (ctx) => {
    await emit(ctx, 'group.deleting', { groupId: group.id, courseId: group.course_id })
    await ctx.db.deleteFrom('group_members').where('group_id', '=', group.id).execute()
    await ctx.db.deleteFrom('grouping_groups').where('group_id', '=', group.id).execute()
    await ctx.db.deleteFrom('groups').where('id', '=', group.id).execute()
    forget(ctx)
    await log(ctx, 'group.deleted', group)
  })
}

/** People who are not in the course are skipped. Gives the number of people added. */
export async function addMembers(ctx: Context, group: Group, userIds: number[]): Promise<number> {
  return inTransaction(ctx, async (ctx) => {
    const added = await ctx.db
      .insertInto('group_members')
      .columns(['group_id', 'user_id', 'added_at'])
      .expression((eb) =>
        eb
          .selectFrom('enrolments')
          .select((eb) => [eb.lit(group.id).as('group_id'), 'user_id', sql<Date>`${new Date()}::timestamp`.as('added_at')])
          .where('course_id', '=', group.course_id)
          .where('ended_at', 'is', null)
          .where('user_id', '=', oneOf(userIds)),
      )
      .onConflict((conflict) => conflict.doNothing())
      .returning('user_id')
      .execute()
    forget(ctx)
    if (added.length > 0) await log(ctx, 'group.member_added', group, { people: added.map((row) => row.user_id) })
    return added.length
  })
}

export async function removeMembers(ctx: Context, group: Group, userIds: number[]): Promise<number> {
  return inTransaction(ctx, async (ctx) => {
    const removed = await ctx.db.deleteFrom('group_members').where('group_id', '=', group.id).where('user_id', '=', oneOf(userIds)).returning('user_id').execute()
    forget(ctx)
    if (removed.length > 0) await log(ctx, 'group.member_removed', group, { people: removed.map((row) => row.user_id) })
    return removed.length
  })
}

/** Someone who leaves the course leaves its groups. */
export async function leaveAll(ctx: Context, courseId: number, userIds: number[]): Promise<void> {
  await ctx.db
    .deleteFrom('group_members')
    .where('user_id', '=', oneOf(userIds))
    .where('group_id', 'in', (eb) => eb.selectFrom('groups').select('id').where('course_id', '=', courseId))
    .execute()
  forget(ctx)
}

/** False when an activity or the course still uses the grouping. Its groups are kept either way. */
export async function deleteGrouping(ctx: Context, groupingId: number): Promise<boolean> {
  return deleted(ctx, async (ctx) => {
    await ctx.db.deleteFrom('grouping_groups').where('grouping_id', '=', groupingId).execute()
    await ctx.db.deleteFrom('groupings').where('id', '=', groupingId).execute()
  })
}

// ---- Many groups at once

export type AutoCreateOptions = {
  /** "Group @" gives A, B ... Z, AA. "Group #" gives 1, 2, 3. */
  scheme: string
  by: 'groups' | 'members'
  /** The number of groups, or of members in each. */
  count: number
  role: '' | 'teacher' | 'assistant' | 'student'
  order: 'random' | 'first_name' | 'last_name'
  prevent_small: boolean
  skip_grouped: boolean
}
export type AutoCreatePlan = { name: string; people: { id: number; name: string }[] }[]

/** What would be made. The same seed always gives the same groups, so the preview is what gets created. */
export async function planGroups(ctx: Context, courseId: number, options: AutoCreateOptions, seed: number): Promise<AutoCreatePlan> {
  let query = ctx.db
    .selectFrom('enrolments')
    .innerJoin('users', 'users.id', 'enrolments.user_id')
    .select(['users.id', 'users.name'])
    .where('enrolments.course_id', '=', courseId)
    .where(isCurrent())
    .orderBy('users.id')
  if (options.role !== '') query = query.where('enrolments.role', '=', options.role)
  if (options.skip_grouped) {
    query = query.where('users.id', 'not in', (eb) =>
      eb.selectFrom('group_members').innerJoin('groups', 'groups.id', 'group_members.group_id').select('group_members.user_id').where('groups.course_id', '=', courseId),
    )
  }
  const people = await query.execute()
  const random = randomFrom(seed)
  const sortKey = {
    first_name: (name: string) => name.toLowerCase(),
    last_name: (name: string) => `${name.slice(name.lastIndexOf(' ') + 1)} ${name}`.toLowerCase(),
    random: () => random(),
  }[options.order]
  const sorted = people
    .map((person) => ({ person, key: sortKey(person.name) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ person }) => person)

  return split(sorted, options).map((members, index) => ({ name: groupName(options.scheme, index), people: members }))
}

export async function createPlanned(ctx: Context, courseId: number, plan: AutoCreatePlan, groupingId?: number | null): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    for (const { name, people } of plan) {
      const group = await createGroup(ctx, courseId, { name })
      await addMembers(
        ctx,
        group,
        people.map((person) => person.id),
      )
      if (groupingId) await ctx.db.insertInto('grouping_groups').values({ grouping_id: groupingId, group_id: group.id }).execute()
    }
  })
}

export function groupName(scheme: string, index: number): string {
  let letters = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters
  return scheme.replace(/[@#]/g, (sign) => (sign === '@' ? letters : String(index + 1)))
}

/** A last group with less than this share of the wanted size is spread over the others. */
const small = 0.7

function split<Person>(people: Person[], { by, count, prevent_small }: AutoCreateOptions): Person[][] {
  let number = count
  if (by === 'members') {
    number = Math.ceil(people.length / count)
    const last = people.length % count
    // Everyone in full groups except the last, unless that one would be too small to work.
    if (!(prevent_small && number > 1 && last > 0 && last < count * small)) {
      return Array.from({ length: number }, (_, index) => people.slice(index * count, (index + 1) * count))
    }
    number--
  }
  // Sizes differ by one person at most.
  const [size, over] = [Math.floor(people.length / number), people.length % number]
  const start = (index: number) => index * size + Math.min(index, over)
  return Array.from({ length: number }, (_, index) => people.slice(start(index), start(index + 1)))
}

/** Numbers from 0 to 1 that look random and are the same for the same seed (mulberry32). Not for secrets. */
function randomFrom(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}
