import { type SqlBool, sql } from 'kysely'
import type { ActivityState, GroupMode, RestrictionSet } from '../../shared/course.ts'
import { isGeneral } from '../../shared/course.ts'
import { findCourse } from '../rights/facts.ts'
import { type CourseRow, canMark } from '../rights/roles.ts'
import { type Activity, activityTypeOf, activityTypes, type Section } from './activities.ts'
import { audit } from './audit.ts'
import { type Access, forget, rulesOf } from './availability.ts'
import { type Context, inTransaction } from './context.ts'
import { fieldErrors, found, missing, refuse } from './errors.ts'
import { visibleToStudents } from './standing.ts'

/**
 * What stands in a course and where. Callers ask for the right first.
 *
 * Positions of sections run 1, 2, 3 without gaps, because "Section 3" and "week 3" are read from them. Position 0 is the
 * General section, which stays where it is. The inside of a subsection is a section too, with parent_activity_id.
 */

/** An activity as the reader sees it, with their own dates on it: for showing only, never save it. */
export type ListedActivity = Activity & { extended_until: Date | null; access: Access; state: ActivityState; subsection: ListedSection | null }
export type ListedSection = Section & { access: Access; activities: ListedActivity[] }

type InCourse = Pick<CourseRow, 'id' | 'deleted_at'>

/** What the reader sees in a course, in reading order. A section locked by "Restrict access" comes without activities. */
export async function contents(ctx: Context, course: InCourse): Promise<ListedSection[]> {
  const me = ctx.user?.id
  if (me === undefined) return []
  // By the role this person acts in here: a guest or a teacher trying out a role has no enrolment that says it.
  const staff = await canMark(ctx, course)
  const [sections, activities, rules] = await Promise.all([
    ctx.db.selectFrom('sections').selectAll().where('course_id', '=', course.id).where('deleted_at', 'is', null).orderBy('position').orderBy('id').execute(),
    ctx.db
      .selectFrom('activities')
      .selectAll()
      .where('course_id', '=', course.id)
      .where('deleted_at', 'is', null)
      .where(staff ? sql<SqlBool>`true` : visibleToStudents())
      .orderBy('position')
      .orderBy('id')
      .execute(),
    rulesOf(ctx, [course.id], me),
  ])
  const inSection = Map.groupBy(activities, (activity) => activity.section_id)
  const insideOf = new Map(sections.map((section) => [section.parent_activity_id, section]))

  // What sits in a locked section or subsection is not shown either: check() looks at everything around it.
  const listed = (section: Section): ListedSection => ({
    ...section,
    access: rules.check(section, me),
    activities: (inSection.get(section.id) ?? []).flatMap((activity) => {
      const access = rules.check(activity, me)
      if (!staff && !access.shown) return []
      const inside = insideOf.get(activity.id)
      return [{ ...activity, ...rules.dates(activity, me), access, state: rules.state(activity, me), subsection: inside ? listed(inside) : null }]
    }),
  })

  return sections
    .filter((section) => section.parent_activity_id === null && (staff || section.is_visible))
    .map(listed)
    .filter((section) => staff || section.access.shown)
}

/** Every activity with a page of its own that the reader can open now, in reading order. */
export async function pages(ctx: Context, course: InCourse): Promise<ListedActivity[]> {
  const staff = await canMark(ctx, course)
  const waits = (activity: ListedActivity) => activity.opens_at !== null && activity.opens_at > new Date() && !activityTypeOf(activity).readsEarly
  return (await contents(ctx, course))
    .flatMap((section) => section.activities.flatMap((activity) => [activity, ...(activity.subsection?.activities ?? [])]))
    .filter((activity) => !activityTypeOf(activity).showsInline && (staff || (activity.access.open && !waits(activity))))
}

/** The activities before and after this one. */
export async function neighbours(ctx: Context, course: InCourse, activityId: number): Promise<{ previous: ListedActivity | null; next: ListedActivity | null }> {
  const all = await pages(ctx, course)
  const at = all.findIndex((activity) => activity.id === activityId)
  return { previous: all[at - 1] ?? null, next: at < 0 ? null : (all[at + 1] ?? null) }
}

// ---- Places

/** One change to the outline of a course at a time, or two people who move things at once leave gaps and doubles. */
export const reorder = <Value>(ctx: Context, courseId: number, work: (ctx: Context) => Promise<Value>): Promise<Value> =>
  inTransaction(ctx, async (ctx) => {
    await ctx.db.selectFrom('courses').select('id').where('id', '=', courseId).forNoKeyUpdate().execute()
    const value = await work(ctx)
    forget(ctx)
    return value
  })

/** Without General unless asked, because General never changes place. */
async function sectionIds(ctx: Context, courseId: number, withGeneral = false): Promise<number[]> {
  const rows = await ctx.db
    .selectFrom('sections')
    .select('id')
    .where('course_id', '=', courseId)
    .where('parent_activity_id', 'is', null)
    .where('deleted_at', 'is', null)
    .where('position', withGeneral ? '>=' : '>', 0)
    .orderBy('position')
    .orderBy('id')
    .execute()
  return rows.map((row) => row.id)
}

async function activityIds(ctx: Context, sectionId: number): Promise<number[]> {
  const rows = await ctx.db.selectFrom('activities').select('id').where('section_id', '=', sectionId).where('deleted_at', 'is', null).orderBy('position').orderBy('id').execute()
  return rows.map((row) => row.id)
}

/** Null when there is nothing on that side. */
function swapped(ids: number[], id: number, step: number): number[] | null {
  const from = ids.indexOf(id)
  const other = from < 0 ? undefined : ids[from + step]
  return other === undefined ? null : ids.map((one) => (one === id ? other : one === other ? id : one))
}

const inserted = (ids: number[], id: number, position: number): number[] => ids.filter((one) => one !== id).toSpliced(Math.max(0, position), 0, id)

const renumber = (ctx: Context, table: 'sections' | 'activities', ids: number[], first: 0 | 1) =>
  sql`update ${sql.table(table)} as t set position = place.n - 1 + ${sql.lit(first)}
    from unnest(${ids}::bigint[]) with ordinality as place(id, n)
    where t.id = place.id and t.position <> place.n - 1 + ${sql.lit(first)}`.execute(ctx.db)

async function nextSectionPosition(ctx: Context, courseId: number): Promise<number> {
  const row = await ctx.db
    .selectFrom('sections')
    .select(({ fn }) => fn.max('position').as('last'))
    .where('course_id', '=', courseId)
    .where('parent_activity_id', 'is', null)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  return (row?.last ?? 0) + 1
}

/** The place at the end of a section. */
export async function nextActivityPosition(ctx: Context, sectionId: number): Promise<number> {
  const row = await ctx.db
    .selectFrom('activities')
    .select(({ fn }) => fn.max('position').as('last'))
    .where('section_id', '=', sectionId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  return (row?.last ?? 0) + 1
}

const stamps = () => ({ created_at: new Date(), updated_at: new Date() })
const jsonOf = (value: unknown): string | null => (value == null ? null : JSON.stringify(value))

// ---- Sections

/** General and some unnamed sections, for a new course. */
export async function beginOutline(ctx: Context, courseId: number, sections = 4): Promise<void> {
  const rows = Array.from({ length: sections + 1 }, (_, position) => ({ course_id: courseId, title: '', position, ...stamps() }))
  await ctx.db.insertInto('sections').values(rows).execute()
}

/** An unnamed section at this place, counted from 1, or at the end. */
export const addSection = (ctx: Context, courseId: number, position: number | null = null): Promise<Section> =>
  reorder(ctx, courseId, async (ctx) => {
    const values = { course_id: courseId, title: '', position: await nextSectionPosition(ctx, courseId), ...stamps() }
    const section = await ctx.db.insertInto('sections').values(values).returningAll().executeTakeFirstOrThrow()
    return position === null ? section : placeSection(ctx, section, position)
  })

/** step is -1 (up) or 1 (down). At either end nothing happens. */
export const moveSection = (ctx: Context, section: Section, step: -1 | 1): Promise<void> =>
  reorder(ctx, section.course_id, async (ctx) => {
    const moved = swapped(await sectionIds(ctx, section.course_id), section.id, step)
    if (moved) await renumber(ctx, 'sections', moved, 1)
  })

/** position counts from 1; anything past either end means that end. General does not move. */
export async function placeSection(ctx: Context, section: Section, position: number): Promise<Section> {
  if (isGeneral(section)) return section
  return reorder(ctx, section.course_id, async (ctx) => {
    await renumber(ctx, 'sections', inserted(await sectionIds(ctx, section.course_id), section.id, position - 1), 1)
    return ctx.db.selectFrom('sections').selectAll().where('id', '=', section.id).executeTakeFirstOrThrow()
  })
}

/** Checked before: the title has at most 200 characters, and cleanRestrictions() made the availability. */
export type SectionChange = Partial<Pick<Section, 'title' | 'summary' | 'is_visible' | 'is_highlighted'>> & { availability?: RestrictionSet | null }
/** General cannot be hidden, and one section at a time is highlighted. */
export async function changeSection(ctx: Context, section: Section, { availability, ...change }: SectionChange): Promise<Section> {
  if (isGeneral(section) && change.is_visible === false) refuse()
  return reorder(ctx, section.course_id, async (ctx) => {
    if (change.is_highlighted) {
      await ctx.db.updateTable('sections').set({ is_highlighted: false }).where('course_id', '=', section.course_id).where('is_highlighted', '=', true).execute()
    }
    return ctx.db
      .updateTable('sections')
      .set({ ...change, ...(availability !== undefined && { availability: jsonOf(availability) }), updated_at: new Date() })
      .where('id', '=', section.id)
      .returningAll()
      .executeTakeFirstOrThrow()
  })
}

/** False, and nothing happens, for General and when there is still an activity in it. The ones after it close the gap. */
export async function deleteSection(ctx: Context, section: Section): Promise<boolean> {
  if (isGeneral(section)) return false
  return reorder(ctx, section.course_id, async (ctx) => {
    if ((await activityIds(ctx, section.id)).length > 0) return false
    await ctx.db.updateTable('sections').set({ deleted_at: new Date(), updated_at: new Date() }).where('id', '=', section.id).execute()
    await renumber(ctx, 'sections', await sectionIds(ctx, section.course_id), 1)
    return true
  })
}

/** Back, at the end of the course. */
export const restoreSection = (ctx: Context, section: Section): Promise<void> =>
  reorder(ctx, section.course_id, async (ctx) => {
    const position = await nextSectionPosition(ctx, section.course_id)
    await ctx.db.updateTable('sections').set({ deleted_at: null, position, updated_at: new Date() }).where('id', '=', section.id).execute()
  })

/** A copy right after the original, with everything in it that can be copied. */
export async function duplicateSection(ctx: Context, section: Section): Promise<Section> {
  if (isGeneral(section)) refuse()
  return reorder(ctx, section.course_id, async (ctx) => {
    const { course_id, title, summary, is_visible } = section
    const values = { course_id, title, summary, is_visible, availability: jsonOf(section.availability), position: await nextSectionPosition(ctx, course_id), ...stamps() }
    const copy = await ctx.db.insertInto('sections').values(values).returningAll().executeTakeFirstOrThrow()
    await copyInside(ctx, section.id, copy)
    return placeSection(ctx, copy, section.position + 1)
  })
}

/** Copies the activities of one section to the end of another. An activity whose add-on is not here cannot be copied. */
export async function copyInside(ctx: Context, sectionId: number, into: Section): Promise<void> {
  const inside = await ctx.db
    .selectFrom('activities')
    .selectAll()
    .where('section_id', '=', sectionId)
    .where('deleted_at', 'is', null)
    .where('type', 'in', [...activityTypes().keys()])
    .orderBy('position')
    .orderBy('id')
    .execute()
  for (const activity of inside) await duplicateActivity(ctx, activity, into)
}

// ---- Activities

/** Past the end of its section, an activity goes into the section next door. */
export const moveActivity = (ctx: Context, activity: Activity, step: -1 | 1): Promise<void> =>
  reorder(ctx, activity.course_id, async (ctx) => {
    const moved = swapped(await activityIds(ctx, activity.section_id), activity.id, step)
    if (moved) {
      await renumber(ctx, 'activities', moved, 0)
      return
    }
    const sections = await sectionIds(ctx, activity.course_id, true)
    const at = sections.indexOf(activity.section_id)
    const next = at < 0 ? undefined : sections[at + step]
    if (next === undefined) return

    const there = await activityIds(ctx, next)
    await ctx.db.updateTable('activities').set({ section_id: next }).where('id', '=', activity.id).execute()
    await renumber(ctx, 'activities', step > 0 ? [activity.id, ...there] : [...there, activity.id], 0)
  })

/** position counts from 0; anything past the end means the end. False, and nothing moves, for a subsection inside another. */
export async function placeActivity(ctx: Context, activity: Activity, into: Section, position: number): Promise<boolean> {
  if (into.course_id !== activity.course_id || into.deleted_at !== null) missing()
  if (activity.type === 'subsection' && into.parent_activity_id !== null) return false
  return reorder(ctx, activity.course_id, async (ctx) => {
    await ctx.db.updateTable('activities').set({ section_id: into.id }).where('id', '=', activity.id).execute()
    await renumber(ctx, 'activities', inserted(await activityIds(ctx, into.id), activity.id, position), 0)
    return true
  })
}

/** What can be changed on the course page without the form. */
export type QuickChange = Partial<Pick<Activity, 'title' | 'is_visible' | 'indent'>> & { group_mode?: GroupMode }
export async function quickChange(ctx: Context, activity: Activity, change: QuickChange): Promise<Activity> {
  const { indent, ...told } = change
  // An activity always has a name, so an empty one changes nothing.
  if (told.title !== undefined) told.title = told.title.trim().slice(0, 200) || activity.title
  if (told.group_mode !== undefined && (await findCourse(ctx, activity.course_id))?.group_mode_forced) {
    fieldErrors({ group_mode: 'The course decides the group mode of every activity.' })
  }
  return inTransaction(ctx, async (ctx) => {
    const after = await ctx.db
      .updateTable('activities')
      .set({ ...told, ...(indent !== undefined && { indent: Math.max(0, Math.min(5, indent)) }), updated_at: new Date() })
      .where('id', '=', activity.id)
      .where('deleted_at', 'is', null)
      .returningAll()
      .executeTakeFirst()
    const changed = found(after)
    forget(ctx)
    if (changed.title !== activity.title) await activityTypeOf(changed).follow?.(ctx, changed, 'renamed')
    if (Object.keys(told).length > 0) await audit(ctx, 'activity.updated', { subject: ['activity', changed.id], courseId: changed.course_id, data: told })
    return changed
  })
}

/** A copy right after the original, or at the end of `into`. Work, marks and completions are never copied. */
export async function duplicateActivity(ctx: Context, activity: Activity, into?: Section): Promise<Activity> {
  const { id, deleted_at, group_mode, grouping_id, availability, ...same } = activity
  const place = { course_id: into?.course_id ?? activity.course_id, section_id: into?.id ?? activity.section_id }
  return reorder(ctx, place.course_id, async (ctx) => {
    const copy = await ctx.db
      .insertInto('activities')
      .values({
        ...same,
        ...place,
        position: await nextActivityPosition(ctx, place.section_id),
        // Groups and restrictions point at things in the same course, so they only make sense there.
        ...(place.course_id === activity.course_id && { group_mode, grouping_id, availability: jsonOf(availability) }),
        ...stamps(),
      })
      .returningAll()
      .executeTakeFirstOrThrow()
    await activityTypeOf(activity).duplicate(ctx, activity, copy)
    if (!into) {
      const ids = await activityIds(ctx, place.section_id)
      await renumber(ctx, 'activities', inserted(ids, copy.id, ids.indexOf(id) + 1), 0)
      await audit(ctx, 'activity.created', { subject: ['activity', copy.id], courseId: place.course_id, data: { title: copy.title, copied_from: id } })
    }
    return ctx.db.selectFrom('activities').selectAll().where('id', '=', copy.id).executeTakeFirstOrThrow()
  })
}

/** Anything people have handed in, tried, posted or been marked on. Without its add-on nobody can tell, so then the answer is yes. */
export async function hasWork(ctx: Context, activity: Activity): Promise<boolean> {
  const type = activityTypeOf(activity)
  if (type.missing || (await type.submitters(ctx, activity)).length > 0) return true
  const { rows } = await sql<{ found: boolean }>`select
    exists (select from submissions where activity_id = ${activity.id})
    or exists (select from quiz_attempts where activity_id = ${activity.id})
    or exists (select from discussions where activity_id = ${activity.id} and deleted_at is null)
    or exists (select from grades join grade_items on grade_items.id = grades.grade_item_id
      where grade_items.activity_id = ${activity.id} and grade_items.deleted_at is null) as found`.execute(ctx.db)
  return rows[0]?.found === true
}

/** False when it holds work, posts or marks, or is a subsection with something in it. */
export async function deleteActivity(ctx: Context, activity: Activity): Promise<boolean> {
  return reorder(ctx, activity.course_id, async (ctx) => {
    const inside = await ctx.db.selectFrom('sections').select('id').where('parent_activity_id', '=', activity.id).executeTakeFirst()
    if ((inside && (await activityIds(ctx, inside.id)).length > 0) || (await hasWork(ctx, activity))) return false
    await ctx.db.updateTable('activities').set({ deleted_at: new Date(), updated_at: new Date() }).where('id', '=', activity.id).execute()
    await activityTypeOf(activity).follow?.(ctx, activity, 'deleted')
    await audit(ctx, 'activity.deleted', { subject: ['activity', activity.id], courseId: activity.course_id, data: { title: activity.title } })
    return true
  })
}

/** Puts a deleted activity back at the end of its section, or of the first one when its own is gone. */
export async function restoreActivity(ctx: Context, activity: Activity): Promise<Activity> {
  return reorder(ctx, activity.course_id, async (ctx) => {
    const [first] = await sectionIds(ctx, activity.course_id, true)
    if (first === undefined) await ctx.db.updateTable('sections').set({ deleted_at: null }).where('id', '=', activity.section_id).execute()
    // Its section may also be the inside of a subsection that is still there.
    const own = await ctx.db
      .selectFrom('sections')
      .leftJoin('activities as parent', 'parent.id', 'sections.parent_activity_id')
      .select('sections.id')
      .where('sections.id', '=', activity.section_id)
      .where('sections.deleted_at', 'is', null)
      .where('parent.deleted_at', 'is', null)
      .executeTakeFirst()
    const section_id = own?.id ?? first ?? activity.section_id
    const restored = await ctx.db
      .updateTable('activities')
      .set({ section_id, position: await nextActivityPosition(ctx, section_id), deleted_at: null, updated_at: new Date() })
      .where('id', '=', activity.id)
      .returningAll()
      .executeTakeFirstOrThrow()
    await activityTypeOf(restored).follow?.(ctx, restored, 'restored')
    await audit(ctx, 'activity.restored', { subject: ['activity', restored.id], courseId: restored.course_id, data: { title: restored.title } })
    return restored
  })
}
