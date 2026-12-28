import { sql } from 'kysely'
import type { ImportForm, ImportResult } from '../../../shared/courses.ts'
import { type Activity, activityTypes, type Course, type Section } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type CopiedIds, remapRestrictions } from '../../core/availability.ts'
import type { Context } from '../../core/context.ts'
import { FieldErrors } from '../../core/errors.ts'
import { addManualItem, type GradeItem, saveCategory, updateItem } from '../../core/gradebook.ts'
import { createGroup } from '../../core/groups.ts'
import { duplicateActivity, reorder } from '../../core/outline.ts'
import { oneOf } from '../../core/standing.ts'

type Ids = Map<number, number>

/**
 * Adds copies of sections and activities of one course to the end of another. Nothing that is there changes, and people's
 * work, marks and posts are never copied. Callers ask for the right in both courses first.
 */
export async function importContent(ctx: Context, from: Course, to: Course, chosen: Omit<ImportForm, 'sourceId'>): Promise<ImportResult> {
  return reorder(ctx, to.id, async (ctx) => {
    const groups = await matchGroups(ctx, from.id, to.id, chosen.groups)
    const lent = await lendItems(ctx, from.id, to.id)
    const book = chosen.gradebook ? await matchGradebook(ctx, from.id, to.id, lent) : { categories: new Map() as Ids, items: new Map() as Ids }

    const top = await sectionsIn(ctx, from.id).where('id', '=', oneOf(chosen.sectionIds)).execute()
    let general = await sectionsIn(ctx, to.id).where('position', '=', 0).executeTakeFirst()
    const last = await sectionsIn(ctx, to.id)
      .clearOrderBy()
      .clearSelect()
      .select(({ fn }) => fn.max('position').as('position'))
      .executeTakeFirstOrThrow()

    const sections: [Section, Section][] = []
    const activities: [Activity, Activity][] = []
    const skipped: string[] = []
    for (const section of top) {
      const isGeneral = section.position === 0
      const into = (isGeneral && general) || (await addCopy(ctx, section, to.id, isGeneral ? 0 : last.position + sections.length + 1, chosen))
      if (isGeneral) general = into
      else sections.push([section, into])

      for (const activity of await activitiesIn(ctx, section.id)) {
        if (!chosen.activities || !chosen.activityIds.includes(activity.id)) continue
        try {
          activities.push([activity, await duplicateActivity(ctx, activity, into)])
        } catch (error) {
          // The rules of its form can have changed since, or its add-on is not here. The rest still goes.
          if (!((error as Error).cause instanceof FieldErrors)) throw error
          skipped.push(activity.title)
        }
      }
    }
    const added = sections.length

    const inside = await insides(ctx, activities)
    sections.push(...inside.sections)
    activities.push(...inside.activities)
    skipped.push(...inside.skipped)

    await place(ctx, lent)
    await relink(ctx, sections, activities, groups, book)

    const result = { sections: added, activities: activities.length, skipped }
    await audit(ctx, 'course.imported', { subject: ['course', to.id], courseId: to.id, data: { from: from.code, ...result } })
    return result
  })
}

const sectionsIn = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('sections')
    .selectAll()
    .where('course_id', '=', courseId)
    .where('parent_activity_id', 'is', null)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')

const activitiesIn = (ctx: Context, sectionId: number): Promise<Activity[]> =>
  ctx.db.selectFrom('activities').selectAll().where('section_id', '=', sectionId).where('deleted_at', 'is', null).orderBy('position').orderBy('id').execute()

const now = () => ({ created_at: new Date(), updated_at: new Date() })

const addCopy = (ctx: Context, section: Section, courseId: number, position: number, { names, visibility }: Pick<ImportForm, 'names' | 'visibility'>): Promise<Section> =>
  ctx.db
    .insertInto('sections')
    .values({
      course_id: courseId,
      position,
      title: names ? section.title : '',
      summary: names ? section.summary : null,
      is_visible: visibility ? section.is_visible : true,
      ...now(),
    })
    .returningAll()
    .executeTakeFirstOrThrow()

/** A subsection copies what is in it by itself, in the same order. An activity whose add-on is not here stays behind. */
async function insides(ctx: Context, copied: [Activity, Activity][]) {
  const pairs = copied.filter(([activity]) => activity.type === 'subsection')
  const rows = await ctx.db
    .selectFrom('sections')
    .selectAll()
    .where('parent_activity_id', '=', oneOf(pairs.flatMap((pair) => pair.map((activity) => activity.id))))
    .execute()
  const insideOf = new Map(rows.map((section) => [section.parent_activity_id, section]))
  const found = { sections: [] as [Section, Section][], activities: [] as [Activity, Activity][], skipped: [] as string[] }
  for (const [original, copy] of pairs) {
    const [old, into] = [insideOf.get(original.id), insideOf.get(copy.id)]
    if (!old || !into) continue
    found.sections.push([old, into])
    const copies = await activitiesIn(ctx, into.id)
    const known = Map.groupBy(await activitiesIn(ctx, old.id), (activity) => activityTypes().has(activity.type))
    found.skipped.push(...(known.get(false) ?? []).map((activity) => activity.title))
    for (const [index, activity] of (known.get(true) ?? []).entries()) found.activities.push([activity, copies[index] as Activity])
  }
  return found
}

/** Where each group and grouping leads: the one with the same name here, made first if that was asked for. */
async function matchGroups(ctx: Context, from: number, to: number, makes: boolean): Promise<Pick<CopiedIds, 'groups' | 'groupings'>> {
  const match = async (table: 'groups' | 'groupings') => {
    const [theirs, ours] = await Promise.all([from, to].map((id) => ctx.db.selectFrom(table).selectAll().where('course_id', '=', id).orderBy('id').execute()))
    const here = new Map(ours?.map((row) => [row.name, row.id]))
    const map: Ids = new Map()
    for (const row of theirs ?? []) {
      const { name, description } = row
      if (!here.has(name) && makes) {
        const made =
          'messaging' in row
            ? // Without its key: that opens a door to the other course.
              await createGroup(ctx, to, { name, description, messaging: row.messaging as boolean, visibility: row.visibility as string })
            : await ctx.db
                .insertInto('groupings')
                .values({ course_id: to, name, description, ...now() })
                .returning('id')
                .executeTakeFirstOrThrow()
        here.set(name, made.id)
      }
      const id = here.get(name)
      if (id !== undefined) map.set(row.id, id)
    }
    return map
  }
  const maps = { groups: await match('groups'), groupings: await match('groupings') }
  if (makes) {
    const links = await ctx.db
      .selectFrom('grouping_groups')
      .selectAll()
      .where('grouping_id', '=', oneOf([...maps.groupings.keys()]))
      .execute()
    const rows = links.map((link) => ({ grouping_id: maps.groupings.get(link.grouping_id) as number, group_id: maps.groups.get(link.group_id) as number }))
    if (rows.length > 0) {
      await ctx.db
        .insertInto('grouping_groups')
        .values(rows)
        .onConflict((conflict) => conflict.doNothing())
        .execute()
    }
  }
  return maps
}

type Placed = Pick<GradeItem, 'id' | 'category_id' | 'scale_id'>

const place = (ctx: Context, items: Placed[]) =>
  sql`update grade_items as t set category_id = place.category, scale_id = place.scale
    from unnest(${items.map((item) => item.id)}::bigint[], ${items.map((item) => item.category_id)}::bigint[], ${items.map((item) => item.scale_id)}::bigint[]) as place(id, category, scale)
    where t.id = place.id`.execute(ctx.db)

/**
 * Activities copy their grade settings through the rules of their own form, which refuse a category or a scale of another
 * course. So inside this transaction the originals have no category, and a scale from here. Gives what to put back.
 */
async function lendItems(ctx: Context, from: number, to: number): Promise<Placed[]> {
  const items = await ctx.db
    .selectFrom('grade_items')
    .select(['id', 'category_id', 'scale_id'])
    .where('course_id', '=', from)
    .where((e) => e.or([e('category_id', 'is not', null), e('scale_id', 'is not', null)]))
    .orderBy('id')
    .forUpdate()
    .execute()
  const scales = await ctx.db
    .selectFrom('scales')
    .selectAll()
    .where('course_id', '=', oneOf([from, to]))
    .orderBy('id')
    .execute()
  const copies: Ids = new Map()
  for (const scale of scales) {
    if (scale.course_id !== from || !items.some((item) => item.scale_id === scale.id)) continue
    const words = JSON.stringify(scale.words)
    const same = scales.find((one) => one.course_id === to && one.name === scale.name && JSON.stringify(one.words) === words)
    const { id: _, ...plain } = scale
    const { id } =
      same ??
      (await ctx.db
        .insertInto('scales')
        .values({ ...plain, words, course_id: to, ...now() })
        .returning('id')
        .executeTakeFirstOrThrow())
    copies.set(scale.id, id)
  }
  await place(
    ctx,
    items.map((item) => ({ id: item.id, category_id: null, scale_id: copies.get(item.scale_id ?? 0) ?? item.scale_id })),
  )
  return items
}

/** Where each grade category and each item added by hand leads: the one with the same name here, or else a new one. */
async function matchGradebook(ctx: Context, from: number, to: number, lent: Placed[]): Promise<{ categories: Ids; items: Ids }> {
  const categories: Ids = new Map()
  const all = await ctx.db
    .selectFrom('grade_categories')
    .selectAll()
    .where('course_id', '=', oneOf([from, to]))
    .orderBy('position')
    .orderBy('id')
    .execute()
  const here = new Map(all.filter((one) => one.course_id === to && one.parent_id !== null).map((one) => [one.name, one.id]))
  const below = Map.groupBy(
    all.filter((one) => one.course_id === from),
    (one) => one.parent_id,
  )
  const copyBelow = async (parent: number, into: number | null): Promise<void> => {
    for (const category of below.get(parent) ?? []) {
      const { id, course_id, position, created_at, updated_at, ...settings } = category
      const copy = here.get(category.name) ?? (await saveCategory(ctx, to, { ...settings, parent_id: into })).id
      here.set(category.name, copy)
      categories.set(id, copy)
      await copyBelow(id, copy)
    }
  }
  // The course total of the other course is not copied: this course adds up in its own way.
  for (const total of below.get(null) ?? []) await copyBelow(total.id, null)

  const items: Ids = new Map()
  const byHand = await ctx.db
    .selectFrom('grade_items')
    .selectAll()
    .where('course_id', '=', oneOf([from, to]))
    .where('activity_id', 'is', null)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')
    .execute()
  const titles = new Map(byHand.filter((item) => item.course_id === to).map((item) => [item.title, item.id]))
  for (const item of byHand.filter((one) => one.course_id === from)) {
    const { title, info, type, scale_id, min_points, max_points, pass_points, is_visible, weight, extra_credit, display, decimals } = item
    const category_id = categories.get(lent.find((one) => one.id === item.id)?.category_id ?? 0) ?? null
    const values = { title, info, type, scale_id, min_points, max_points, pass_points, is_visible, weight, extra_credit, display, decimals, category_id }
    const id = titles.get(title) ?? (await addManualItem(ctx, to, values)).id
    titles.set(title, id)
    items.set(item.id, id)
  }
  return { categories, items }
}

/** What the copies say about each other, about groups and about the gradebook. */
async function relink(
  ctx: Context,
  sections: [Section, Section][],
  activities: [Activity, Activity][],
  groups: Pick<CopiedIds, 'groups' | 'groupings'>,
  book: { categories: Ids; items: Ids },
): Promise<void> {
  const copies: Ids = new Map(activities.map(([original, copy]) => [original.id, copy.id]))
  const columns = await ctx.db
    .selectFrom('grade_items')
    .selectAll()
    .where('activity_id', '=', oneOf([...copies].flat()))
    .execute()
  const columnOf = new Map(columns.map((item) => [item.activity_id, item]))
  for (const [from, to] of copies) {
    const [old, item] = [columnOf.get(from), columnOf.get(to)]
    if (!old || !item) continue
    book.items.set(old.id, item.id)
    const { weight, extra_credit, display, decimals } = old
    await updateItem(ctx, item, { weight, extra_credit, display, decimals, category_id: book.categories.get(old.category_id ?? 0) ?? null })
  }

  const ids: CopiedIds = { activities: copies, items: book.items, ...groups }
  const restrictions = (original: Section | Activity) =>
    original.availability === null ? null : JSON.stringify(remapRestrictions(original.availability as Parameters<typeof remapRestrictions>[0], ids))
  for (const [original, copy] of sections) {
    if (original.availability !== null)
      await ctx.db
        .updateTable('sections')
        .set({ availability: restrictions(original) })
        .where('id', '=', copy.id)
        .execute()
  }
  for (const [original, copy] of activities) {
    if (original.availability === null && original.group_mode === copy.group_mode && original.grouping_id === null) continue
    await ctx.db
      .updateTable('activities')
      .set({ availability: restrictions(original), group_mode: original.group_mode, grouping_id: groups.groupings.get(original.grouping_id ?? 0) ?? null })
      .where('id', '=', copy.id)
      .execute()
  }
}
