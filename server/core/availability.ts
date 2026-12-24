import { type SqlBool, sql } from 'kysely'
import { type ActivityState, eachHasAnEye, noRestrictions, operatorLabels, profileFieldLabels, type Restriction, type RestrictionSet, sectionTitle } from '../../shared/course.ts'
import { round } from '../../shared/grades.ts'
import { readsAsGuest } from '../rights/guests.ts'
import { managesSite } from '../rights/roles.ts'
import type { Course } from './activities.ts'
import { type Context, once } from './context.ts'
import { fieldErrors } from './errors.ts'
import { type OwnDates, ownDates } from './own-dates.ts'
import { type ReleasedMarks, releasedMarks } from './released-marks.ts'
import type { User } from './session.ts'
import { isCurrent, oneOf, standings, visibleToStudents } from './standing.ts'
import { time } from './time.ts'

export { visibleToStudents }

/** What "Restrict access" says. shown is false when the person must not know the thing exists. */
export type Access = { open: boolean; shown: boolean; reasons: string[] }
export type ActivityRef = { id: number; course_id: number; section_id: number }
export type SectionRef = { id: number; course_id: number; parent_activity_id: number | null }

/** The answers for many activities and people of these courses, read in a few queries. Nothing below asks the database. */
export type Rules = {
  /** "Restrict access" of this and of everything it sits inside. Staff always get in. */
  check(item: ActivityRef | SectionRef, userId: number): Access
  /** Everything together: hidden things, "Restrict access", the person's own dates and the dates of the course. */
  state(activity: { id: number; course_id: number }, userId: number): ActivityState
  dates(activity: { id: number; course_id: number }, userId: number): OwnDates
  /** Every activity of the courses, the hidden ones too. */
  activities: ActivityRef[]
}

const free: Access = { open: true, shown: true, reasons: [] }
const secret: Access = { open: false, shown: false, reasons: [] }

/** Everything the restrictions of these courses need to know about these people. */
async function read(ctx: Context, courseIds: number[], userIds: number[]) {
  const [courses, sections, activities, standing, dates] = await Promise.all([
    ctx.db.selectFrom('courses').select(['id', 'deleted_at', 'is_published', 'starts_at', 'ends_at']).where('id', '=', oneOf(courseIds)).where('deleted_at', 'is', null).execute(),
    ctx.db
      .selectFrom('sections')
      .select(['id', 'course_id', 'is_visible', 'parent_activity_id', 'availability'])
      .where('course_id', '=', oneOf(courseIds))
      .where('deleted_at', 'is', null)
      .execute(),
    ctx.db
      .selectFrom('activities')
      .select(['id', 'course_id', 'section_id', 'title', 'is_visible', 'opens_at', 'due_at', 'closes_at', 'availability'])
      .where('course_id', '=', oneOf(courseIds))
      .where('deleted_at', 'is', null)
      .execute(),
    standings(ctx, courseIds, userIds),
    ownDates(ctx, { courseIds }, userIds),
  ])

  const asked = [...sections, ...activities].flatMap((row) => (row.availability ? leaves(row.availability as RestrictionSet) : []))
  const asks = (...types: Restriction['type'][]) => asked.some((one) => types.includes(one.type))
  const none: never[] = []
  const [done, marks, items, groups, members, groupings, profiles, shownDates, guestOf] = await Promise.all([
    asks('completion')
      ? ctx.db
          .selectFrom('activity_completions')
          .select(['activity_id', 'user_id'])
          .where('activity_id', '=', oneOf(asked.flatMap((one) => (one.type === 'completion' ? [one.activity_id] : []))))
          .where('user_id', '=', oneOf(userIds))
          .execute()
      : none,
    asks('completion', 'grade')
      ? releasedMarks(
          ctx,
          courseIds,
          userIds,
          asked.some((one) => one.type === 'grade' && one.item === 'total'),
        )
      : null,
    asks('grade')
      ? ctx.db.selectFrom('grade_items').select(['id', 'title', 'activity_id', 'is_visible']).where('course_id', '=', oneOf(courseIds)).where('deleted_at', 'is', null).execute()
      : none,
    asks('group') ? ctx.db.selectFrom('groups').select(['id', 'name', 'visibility']).where('course_id', '=', oneOf(courseIds)).execute() : none,
    asks('group', 'grouping')
      ? ctx.db
          .selectFrom('group_members')
          .innerJoin('groups', 'groups.id', 'group_members.group_id')
          .leftJoin('grouping_groups', 'grouping_groups.group_id', 'groups.id')
          .select(['groups.course_id', 'group_members.user_id', 'group_members.group_id', 'grouping_groups.grouping_id'])
          .where('groups.course_id', '=', oneOf(courseIds))
          .where('group_members.user_id', '=', oneOf(userIds))
          .execute()
      : none,
    asks('grouping') ? ctx.db.selectFrom('groupings').select(['id', 'name']).where('course_id', '=', oneOf(courseIds)).execute() : none,
    asks('profile') ? ctx.db.selectFrom('users').select(['id', 'name', 'email', 'city', 'country', 'timezone']).where('id', '=', oneOf(userIds)).execute() : none,
    Promise.all(asked.flatMap((one) => (one.type === 'date' ? [time.show(ctx, new Date(one.at)).then((text) => [one.at, text] as const)] : []))),
    // Only whoever asks can be a guest.
    Promise.all(
      courses.map(async (course) => {
        const me = ctx.user?.id
        if (me === undefined || !userIds.includes(me) || standing(course.id, me).learns || standing(course.id, me).marks) return 0
        return (await readsAsGuest(ctx, course)) ? course.id : 0
      }),
    ),
  ])

  const byId = <Row extends { id: number }>(rows: Row[]) => new Map(rows.map((row) => [row.id, row]))
  return {
    courses: byId(courses),
    sections: byId(sections),
    activities: byId(activities),
    standing,
    dates,
    done: new Set(done.map((row) => `${row.activity_id} ${row.user_id}`)),
    marks: marks as ReleasedMarks,
    items: byId(items),
    groups: byId(groups),
    members: Map.groupBy(members, (row) => `${row.course_id} ${row.user_id}`),
    groupings: byId(groupings),
    profiles: byId(profiles),
    shownDates: new Map(shownDates),
    guestOf: new Set(guestOf),
  }
}
type Facts = Awaited<ReturnType<typeof read>>
/** Who the question is about, and in which course. staff: they read every title. */
type Asked = { facts: Facts; courseId: number; userId: number; staff: boolean }

const leaves = (set: RestrictionSet): Restriction[] => set.conditions.flatMap((one) => (one.type === 'set' ? leaves(one) : [one]))

export async function rulesFor(ctx: Context, courseIds: number[], userIds: number[]): Promise<Rules> {
  const facts = await read(ctx, courseIds, userIds)

  const check = (item: ActivityRef | SectionRef, userId: number): Access => {
    const own = treeOf('section_id' in item ? facts.activities.get(item.id) : facts.sections.get(item.id))
    const outer = around(facts, item)
    if (own === null && outer.length === 0) return free
    if (!facts.courses.has(item.course_id)) return secret

    const staff = facts.standing(item.course_id, userId).marks
    const asked: Asked = { facts, courseId: item.course_id, userId, staff }
    if (staff) return { ...free, reasons: own ? unmet(own, asked) : [] }
    if (!isListed(own, outer, asked)) return secret
    return own === null || holds(own, asked) ? free : { open: false, shown: true, reasons: unmet(own, asked) }
  }

  const dates: Rules['dates'] = ({ id }, userId) => facts.dates(facts.activities.get(id) ?? { id, opens_at: null, due_at: null, closes_at: null }, userId)

  return {
    check,
    dates,
    state({ id }, userId) {
      const activity = facts.activities.get(id)
      const course = activity && facts.courses.get(activity.course_id)
      if (!activity || !course || !visibleInGeneral(facts, activity)) return 'hidden'
      const { learns, marks } = facts.standing(course.id, userId)
      if (!learns && !marks && !facts.guestOf.has(course.id)) return 'hidden'

      const access = check(activity, userId)
      if (!access.open) return access.shown ? 'restricted' : 'hidden'

      const now = new Date()
      const own = dates(activity, userId)
      if (own.opens_at && own.opens_at > now) return 'not_yet_open'
      const closed = own.closes_at !== null && own.closes_at <= now && !(own.extended_until && own.extended_until > now)
      return closed || (course.ends_at && course.ends_at <= now) ? 'closed' : 'open'
    },
    activities: [...facts.activities.values()],
  }
}

/** The rules of these courses for one person, read once per request. */
export const rulesOf = (ctx: Context, courseIds: number[], userId: number): Promise<Rules> => once(ctx, `rules ${userId} ${courseIds}`, () => rulesFor(ctx, courseIds, [userId]))

/** Safe to call for every row of a page about one person. For a list of people: rulesFor(). */
export const check = async (ctx: Context, item: ActivityRef | SectionRef, userId: number): Promise<Access> => (await rulesOf(ctx, [item.course_id], userId)).check(item, userId)

export const state = async (ctx: Context, activity: { id: number; course_id: number }, userId: number): Promise<ActivityState> =>
  (await rulesOf(ctx, [activity.course_id], userId)).state(activity, userId)

/** Call this after changing activities, sections, completions, marks, groups or dates, when the same request asks on. */
export function forget(ctx: Context): void {
  for (const key of ctx.memo.keys()) if (key.startsWith('rules ')) ctx.memo.delete(key)
}

const treeOf = (row: { availability: unknown } | undefined): RestrictionSet | null => (row?.availability as RestrictionSet | null) ?? null

/** The restrictions of whatever this sits in: its section, and for a subsection the section around that. */
function around(facts: Facts, item: ActivityRef | SectionRef): RestrictionSet[] {
  const trees: (RestrictionSet | null)[] = []
  let section = 'section_id' in item ? facts.sections.get(item.section_id) : undefined
  if (section) trees.push(treeOf(section))
  let parentId = 'section_id' in item ? section?.parent_activity_id : item.parent_activity_id

  while (parentId) {
    const parent = facts.activities.get(parentId)
    section = parent && facts.sections.get(parent.section_id)
    trees.push(treeOf(parent), treeOf(section))
    parentId = section?.parent_activity_id
  }
  return trees.filter((tree) => tree !== null)
}

/** The inside of a closed section is not listed, whatever its own restrictions say. */
const isListed = (own: RestrictionSet | null, outer: RestrictionSet[], asked: Asked): boolean =>
  outer.every((tree) => holds(tree, asked)) && (own === null || holds(own, asked) || isShown(own, asked))

/** Every eye that matters must be open. */
const isShown = (tree: RestrictionSet, asked: Asked): boolean => (eachHasAnEye(tree) ? tree.conditions.every((one) => one.show || holds(one, asked, !tree.must)) : tree.show)

/** What is missing, or for staff everything that is asked. */
function unmet(tree: RestrictionSet, asked: Asked): string[] {
  if (!eachHasAnEye(tree)) return [textOf(tree, asked)]
  return tree.conditions.filter((one) => asked.staff || !holds(one, asked, !tree.must)).map((one) => textOf(one, asked, !tree.must))
}

/** "Not all of a, b" reads as "one of: not a, not b", and "not any" as "all of: not a, not b". */
function reading(set: RestrictionSet, not: boolean): { any: boolean; not: boolean } {
  const turned = not !== !set.must
  return { any: (set.match === 'any') !== turned, not: turned }
}

const isSet = (one: Restriction | RestrictionSet): one is RestrictionSet => 'conditions' in one

function holds(condition: Restriction | RestrictionSet, asked: Asked, not = false): boolean {
  if (isSet(condition)) {
    const { any, not: turned } = reading(condition, not)
    return any ? condition.conditions.some((one) => holds(one, asked, turned)) : condition.conditions.every((one) => holds(one, asked, turned))
  }
  const isMet = met(condition, asked)
  // Something that no longer exists can be neither met nor "not met", so it always keeps people out.
  return isMet !== null && isMet !== not
}

function met(one: Restriction, { facts, courseId, userId }: Asked): boolean | null {
  switch (one.type) {
    case 'completion': {
      if (facts.activities.get(one.activity_id)?.course_id !== courseId) return null
      const done = facts.done.has(`${one.activity_id} ${userId}`)
      if (one.state === 'complete') return done
      if (one.state === 'incomplete') return !done
      return facts.marks.passed(one.activity_id, userId) === (one.state === 'passed')
    }
    case 'date':
      return new Date(one.at) > new Date() === (one.direction === 'until')
    case 'grade': {
      const item = one.item === 'total' ? null : facts.items.get(one.item)
      if (item === undefined || (item?.activity_id && !facts.activities.has(item.activity_id))) return null
      const percent = item === null ? facts.marks.total(courseId, userId) : facts.marks.percent(item.id, userId)
      if (percent === null) return false
      // Rounded, or a third of 30 points would fall just short of a third.
      const rounded = round(percent, 2)
      return (one.min === null || rounded >= one.min) && (one.max === null || rounded < one.max)
    }
    case 'group': {
      const own = facts.members.get(`${courseId} ${userId}`) ?? []
      if (one.group_id === null) return own.length > 0
      return facts.groups.has(one.group_id) ? own.some((row) => row.group_id === one.group_id) : null
    }
    case 'grouping':
      if (!facts.groupings.has(one.grouping_id)) return null
      return (facts.members.get(`${courseId} ${userId}`) ?? []).some((row) => row.grouping_id === one.grouping_id)
    case 'profile': {
      const value = (facts.profiles.get(userId)?.[one.field] ?? '').toLowerCase()
      const wanted = one.value.toLowerCase()
      return {
        contains: value.includes(wanted),
        not_contains: !value.includes(wanted),
        equals: value === wanted,
        starts: value.startsWith(wanted),
        ends: value.endsWith(wanted),
        empty: value === '',
        not_empty: value !== '',
      }[one.operator]
    }
    default:
      return null
  }
}

/** Staff read the title. Students only if they may know the activity exists. */
function activityTitle(id: number, asked: Asked): string {
  const activity = asked.facts.activities.get(id)
  if (!activity) return '(a deleted activity)'
  // Asks whether it is listed, never why not, so two activities that wait for each other do not go round in circles.
  const known = asked.staff || (visibleInGeneral(asked.facts, activity) && isListed(treeOf(activity), around(asked.facts, activity), asked))
  return known ? activity.title : 'another activity'
}

function itemTitle(id: number, asked: Asked): string {
  const item = asked.facts.items.get(id)
  if (!item) return '(a deleted grade item)'
  if (item.activity_id !== null) return asked.facts.activities.has(item.activity_id) ? activityTitle(item.activity_id, asked) : '(a deleted grade item)'
  return asked.staff || item.is_visible ? (item.title ?? '') : 'another activity'
}

/** The same as visibleToStudents(), on rows that are read already. */
function visibleInGeneral(facts: Facts, activity: { course_id: number; section_id: number; is_visible: boolean }): boolean {
  const course = facts.courses.get(activity.course_id)
  const section = facts.sections.get(activity.section_id)
  if (!activity.is_visible || !section?.is_visible || !course?.is_published || (course.starts_at && course.starts_at > new Date())) return false
  if (section.parent_activity_id === null) return true
  const parent = facts.activities.get(section.parent_activity_id)
  return parent?.is_visible === true && facts.sections.get(parent.section_id)?.is_visible === true
}

function textOf(one: Restriction | RestrictionSet, asked: Asked, not = false): string {
  if (isSet(one)) {
    const { any, not: turned } = reading(one, not)
    const list = one.conditions.map((child) => textOf(child, asked, turned))
    const last = list.pop() ?? ''
    if (list.length === 0) return last
    return any ? `one of these is true: ${list.join('; ')} or ${last}` : `all of these are true: ${list.join('; ')} and ${last}`
  }
  const { facts, staff } = asked
  switch (one.type) {
    case 'completion': {
      const title = activityTitle(one.activity_id, asked)
      if (one.state === 'passed') return `You have ${not ? 'not ' : ''}passed ${title}`
      if (one.state === 'failed') return not ? `You have not failed ${title}` : `You have a mark below the pass mark in ${title}`
      return `The activity ${title} is ${(one.state === 'complete') === not ? 'not ' : ''}marked complete`
    }
    case 'date':
      return `Available ${(one.direction === 'from') !== not ? 'from' : 'until'} ${facts.shownDates.get(one.at)}`
    case 'grade': {
      const title = one.item === 'total' ? 'the course total' : itemTitle(one.item, asked)
      const grade =
        one.min !== null && one.max !== null
          ? `a grade from ${one.min}% to under ${one.max}%`
          : one.min !== null
            ? `a grade of at least ${one.min}%`
            : one.max !== null
              ? `a grade under ${one.max}%`
              : 'a grade'
      return `You ${not ? 'do not ' : ''}have ${grade} in ${title}`
    }
    case 'group':
    case 'grouping': {
      // A group that is not visible to everyone keeps its name from students.
      const group = one.type === 'group' && one.group_id !== null ? facts.groups.get(one.group_id) : undefined
      const name =
        one.type === 'grouping'
          ? `a group in ${facts.groupings.get(one.grouping_id)?.name ?? '(a deleted grouping)'}`
          : one.group_id === null
            ? 'any group'
            : !group
              ? '(a deleted group)'
              : staff || group.visibility === 'all'
                ? group.name
                : 'a certain group'
      return `You ${not ? 'do not ' : ''}belong to ${name}`
    }
    case 'profile': {
      const value = one.operator === 'empty' || one.operator === 'not_empty' ? '' : ` ${one.value}`
      return `${not ? 'This is not true: your' : 'Your'} ${profileFieldLabels[one.field]} ${operatorLabels[one.operator].toLowerCase()}${value}`
    }
    default:
      return ''
  }
}

// ---- For queries

const isOneOf = (ids: number[]) => sql<SqlBool>`activities.id = ${oneOf(ids)}`

/** The courses this person learns in now. */
const learntCourses = async (ctx: Context, userId: number): Promise<number[]> =>
  (await ctx.db.selectFrom('enrolments').select('course_id').where('user_id', '=', userId).where('role', '=', 'student').where(isCurrent()).execute()).map((row) => row.course_id)

/** Activities in the courses of this student whose restrictions give the asked answer. */
async function idsWhere(ctx: Context, userId: number, wanted: (access: Access) => boolean): Promise<number[]> {
  const learnt = oneOf(await learntCourses(ctx, userId))
  // Most courses have no restrictions, and then there is nothing to work out.
  const { rows } = await sql<{ id: number }>`
    select course_id as id from sections where course_id = ${learnt} and deleted_at is null and availability is not null
    union select course_id from activities where course_id = ${learnt} and deleted_at is null and availability is not null`.execute(ctx.db)
  if (rows.length === 0) return []
  const rules = await rulesOf(
    ctx,
    rows.map((row) => row.id),
    userId,
  )
  return rules.activities.filter((activity) => wanted(rules.check(activity, userId))).map((activity) => activity.id)
}

/** Activities in the courses of this student that "Restrict access" keeps secret from them. */
export const hiddenIds = (ctx: Context, userId: number): Promise<number[]> => once(ctx, `rules hidden ${userId}`, () => idsWhere(ctx, userId, (access) => !access.shown))

/** The same for all they cannot go into, the secret ones included. */
export const closedIds = (ctx: Context, userId: number): Promise<number[]> => once(ctx, `rules closed ${userId}`, () => idsWhere(ctx, userId, (access) => !access.open))

/** For .where() on 'activities': what this person may see listed. For staff everything in their courses. */
export async function visibleTo(ctx: Context, user: Pick<User, 'id' | 'site_role'>) {
  if (managesSite(user)) return sql<SqlBool>`(activities.deleted_at is null and exists (select from courses c where c.id = activities.course_id and c.deleted_at is null))`
  const hidden = await hiddenIds(ctx, user.id)
  return sql<SqlBool>`(activities.deleted_at is null and exists (
    select from enrolments join courses c on c.id = enrolments.course_id and c.deleted_at is null
    where enrolments.course_id = activities.course_id and enrolments.user_id = ${user.id} and ${isCurrent()}
      and (enrolments.role in ('teacher', 'assistant') or (enrolments.role = 'student' and ${visibleToStudents()} and activities.id <> all(${hidden}::bigint[])))))`
}

/** For .where() on 'activities': where this student can work now, by their own dates. */
export async function openTo(ctx: Context, userId: number) {
  const rules = await rulesOf(ctx, await learntCourses(ctx, userId), userId)
  return isOneOf(rules.activities.filter((activity) => rules.state(activity, userId) === 'open').map((activity) => activity.id))
}

// ---- The editor

/** Checks what the form sent against this course and turns its times into UTC. Null when nothing is asked. */
export async function cleanRestrictions(
  ctx: Context,
  courseId: number,
  set: RestrictionSet | null | undefined,
  /** An activity cannot wait for itself. */
  selfId = 0,
): Promise<RestrictionSet | null> {
  if (!set || set.conditions.length === 0) return null
  const [activities, items, groups, groupings] = await Promise.all([
    ctx.db.selectFrom('activities').select('id').where('course_id', '=', courseId).where('deleted_at', 'is', null).where('id', '!=', selfId).execute(),
    ctx.db
      .selectFrom('grade_items')
      .select('id')
      .where('course_id', '=', courseId)
      .where('deleted_at', 'is', null)
      .where((eb) => eb.or([eb('activity_id', 'is', null), eb('activity_id', '!=', selfId)]))
      .execute(),
    ctx.db.selectFrom('groups').select('id').where('course_id', '=', courseId).execute(),
    ctx.db.selectFrom('groupings').select('id').where('course_id', '=', courseId).execute(),
  ])
  const errors: Record<string, string> = {}
  const known = (rows: { id: number }[], id: number, field: string, message: string) => {
    if (!rows.some((row) => row.id === id)) errors[field] = message
  }

  const clean = async (one: RestrictionSet, path: string): Promise<RestrictionSet> => ({
    ...one,
    conditions: await Promise.all(
      one.conditions.map(async (condition, index): Promise<Restriction> => {
        const at = `${path}.conditions.${index}`
        switch (condition.type) {
          case 'set':
            return { ...(await clean(condition, at)), type: 'set' }
          case 'date':
            return { ...condition, at: `${(await time.toUtc(ctx, condition.at, `${at}.at`)).toISOString().slice(0, 19)}Z` }
          case 'completion':
            known(activities, condition.activity_id, `${at}.activity_id`, 'Choose an activity.')
            return condition
          case 'grade':
            if (condition.item !== 'total') known(items, condition.item, `${at}.item`, 'Choose a grade.')
            return condition
          case 'group':
            if (condition.group_id !== null) known(groups, condition.group_id, `${at}.group_id`, 'Choose a group.')
            return condition
          case 'grouping':
            known(groupings, condition.grouping_id, `${at}.grouping_id`, 'Choose a grouping.')
            return condition
          default:
            return condition
        }
      }),
    ),
  })

  const cleaned = await clean(set, 'availability')
  return Object.keys(errors).length > 0 ? fieldErrors(errors) : cleaned
}

/** The stored form with dates in the reader's own time zone, for the editor. */
export async function restrictionsForForm(ctx: Context, stored: unknown): Promise<RestrictionSet> {
  const set = (stored as RestrictionSet | null) ?? noRestrictions
  const conditions = await Promise.all(
    set.conditions.map(async (one): Promise<Restriction> => {
      if (one.type === 'set') return { ...(await restrictionsForForm(ctx, one)), type: 'set' }
      return one.type === 'date' ? { ...one, at: await time.forInput(ctx, new Date(one.at)) } : one
    }),
  )
  return { ...set, conditions }
}

export type CopiedIds = Record<'activities' | 'items' | 'groups' | 'groupings', Map<number, number>>
/**
 * New ids for a copy in another course. Whatever was not copied gets 0, which keeps people out until a teacher looks at
 * it, because dropping the condition would open the activity to everyone.
 */
export function remapRestrictions<Set extends RestrictionSet>(set: Set, ids: CopiedIds): Set {
  const conditions = set.conditions.map((one): Restriction => {
    if (one.type === 'set') return remapRestrictions(one, ids)
    if (one.type === 'completion') return { ...one, activity_id: ids.activities.get(one.activity_id) ?? 0 }
    if (one.type === 'grade' && one.item !== 'total') return { ...one, item: ids.items.get(one.item) ?? 0 }
    if (one.type === 'group' && one.group_id !== null) return { ...one, group_id: ids.groups.get(one.group_id) ?? 0 }
    return one.type === 'grouping' ? { ...one, grouping_id: ids.groupings.get(one.grouping_id) ?? 0 } : one
  })
  return { ...set, conditions }
}

type Named = { id: number; name: string }
/** What the lists in the editor offer. */
export type RestrictionChoices = {
  types: { type: Restriction['type']; label: string; help: string }[]
  /** By section, in the order of the course page. */
  activities: { section: string; activities: { id: number; title: string }[] }[]
  items: Named[]
  groups: Named[]
  groupings: Named[]
}

export async function restrictionChoices(ctx: Context, course: Pick<Course, 'id' | 'format' | 'starts_at'>, selfId = 0): Promise<RestrictionChoices> {
  const [activities, items, groups, groupings, zone] = await Promise.all([
    ctx.db
      .selectFrom('activities')
      .innerJoin('sections', 'sections.id', 'activities.section_id')
      .leftJoin('activities as parent', 'parent.id', 'sections.parent_activity_id')
      .leftJoin('sections as around', 'around.id', 'parent.section_id')
      .select(['activities.id', 'activities.title', 'activities.section_id', 'sections.title as section', 'sections.position', 'sections.parent_activity_id'])
      .select('parent.title as parent_title')
      .where('activities.course_id', '=', course.id)
      .where('activities.deleted_at', 'is', null)
      .where('activities.id', '!=', selfId)
      .orderBy(sql`coalesce(around.position, sections.position), around.position is not null, parent.position, sections.id, activities.position, activities.id`)
      .execute(),
    ctx.db
      .selectFrom('grade_items')
      .leftJoin('activities', 'activities.id', 'grade_items.activity_id')
      .select(['grade_items.id', sql<string>`coalesce(activities.title, grade_items.title, '')`.as('name')])
      .where('grade_items.course_id', '=', course.id)
      .where('grade_items.deleted_at', 'is', null)
      .where('activities.deleted_at', 'is', null)
      .where((eb) => eb.or([eb('grade_items.activity_id', 'is', null), eb('grade_items.activity_id', '!=', selfId)]))
      .orderBy('grade_items.position')
      .orderBy('grade_items.id')
      .execute(),
    ctx.db.selectFrom('groups').select(['id', 'name']).where('course_id', '=', course.id).orderBy('name').execute(),
    ctx.db.selectFrom('groupings').select(['id', 'name']).where('course_id', '=', course.id).orderBy('name').execute(),
    time.zoneOf(ctx),
  ])

  return {
    types: [
      { type: 'completion', label: 'Activity completion', help: 'Another activity must, or must not, be done first.' },
      { type: 'date', label: 'Date', help: 'Only from, or only until, a date and time.' },
      { type: 'grade', label: 'Grade', help: 'Students need a certain grade.' },
      ...(groups.length > 0 ? [{ type: 'group' as const, label: 'Group', help: 'Only students in one group, or in any group.' }] : []),
      ...(groupings.length > 0 ? [{ type: 'grouping' as const, label: 'Grouping', help: 'Only students in a group of this grouping.' }] : []),
      { type: 'profile', label: 'User profile', help: "Based on a field in the student's profile." },
      { type: 'set', label: 'Restriction set', help: 'Several restrictions that count as one.' },
    ],
    activities: [...Map.groupBy(activities, (activity) => activity.section_id).values()].flatMap((inside) => {
      const [first] = inside
      if (!first) return []
      const section = sectionTitle({ ...first, title: first.section }, course, zone, first.parent_title)
      return [{ section, activities: inside.map(({ id, title }) => ({ id, title })) }]
    }),
    items,
    groups,
    groupings,
  }
}
