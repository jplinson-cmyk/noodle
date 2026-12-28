import type { GroupingForm } from '../../../shared/groups.ts'
import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { conflict, fieldErrors, found } from '../../core/errors.ts'
import { courseChoices, deleteGrouping, type Grouping, inOrder } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { alone, head, same } from './groups.ts'

export const groupingsOf = async (ctx: Context, courseId: number): Promise<Grouping[]> =>
  inOrder(await ctx.db.selectFrom('groupings').selectAll().where('course_id', '=', courseId).execute())

/** Which groups are in which groupings of this course. */
export const linksIn = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('grouping_groups')
    .innerJoin('groupings', 'groupings.id', 'grouping_groups.grouping_id')
    .select(['grouping_id', 'group_id'])
    .where('course_id', '=', courseId)
    .execute()

/** With the names of the groups that the reader may see. */
export async function readGroupings(ctx: Context, course: Course) {
  const [groupings, groups, links] = await Promise.all([groupingsOf(ctx, course.id), courseChoices(ctx, course), linksIn(ctx, course.id)])
  const inside = new Set(links.map((link) => `${link.grouping_id} ${link.group_id}`))
  return {
    course: await head(ctx, course),
    groupings: groupings.map(({ id, name }) => ({ id, name, groups: groups.filter((group) => inside.has(`${id} ${group.id}`)).map((group) => group.name) })),
  }
}

const groupingIn = async (ctx: Context, courseId: number, id: number): Promise<Grouping> =>
  found(await ctx.db.selectFrom('groupings').selectAll().where('id', '=', id).where('course_id', '=', courseId).executeTakeFirst())

/** For both dialogs: its own fields, and which of the groups are in it. */
export async function readGrouping(ctx: Context, course: Course, id: number) {
  const { name, id_number, description } = await groupingIn(ctx, course.id, id)
  const [groups, links] = await Promise.all([courseChoices(ctx, course), linksIn(ctx, course.id)])
  const inside = new Set(links.filter((link) => link.grouping_id === id).map((link) => link.group_id))
  return {
    values: { name, id_number: id_number ?? '', description: description ?? '' } satisfies GroupingForm,
    choices: groups.map((group) => ({ id: group.id, name: group.name })),
    groups: groups.map((group) => group.id).filter((groupId) => inside.has(groupId)),
  }
}

/** id null: a new one. */
export const saveGrouping = (ctx: Context, courseId: number, id: number | null, form: GroupingForm): Promise<void> =>
  alone(ctx, courseId, async (ctx) => {
    const before = id === null ? null : await groupingIn(ctx, courseId, id)
    const others = (await groupingsOf(ctx, courseId)).filter((grouping) => grouping.id !== id)
    const errors: Record<string, string> = {}
    if (form.name !== before?.name && others.some((grouping) => same(grouping.name, form.name))) errors.name = 'Another grouping has this name already.'
    if (form.id_number && form.id_number !== before?.id_number && others.some((grouping) => grouping.id_number === form.id_number)) {
      errors.id_number = 'Another grouping uses this ID number already.'
    }
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    const now = new Date()
    const values = { name: form.name, id_number: form.id_number || null, description: form.description.trim() ? form.description : null, updated_at: now }
    if (before) await ctx.db.updateTable('groupings').set(values).where('id', '=', before.id).execute()
    else
      await ctx.db
        .insertInto('groupings')
        .values({ ...values, course_id: courseId, created_at: now })
        .execute()
  })

/** Those chosen are in it and the others are not. Groups that this person does not see stay as they are. */
export const chooseGroups = (ctx: Context, course: Course, id: number, chosen: number[]): Promise<void> =>
  alone(ctx, course.id, async (ctx) => {
    await groupingIn(ctx, course.id, id)
    const seen = (await courseChoices(ctx, course)).map((group) => group.id)
    const inside = seen.filter((groupId) => chosen.includes(groupId))
    const outside = seen.filter((groupId) => !chosen.includes(groupId))
    await ctx.db.deleteFrom('grouping_groups').where('grouping_id', '=', id).where('group_id', '=', oneOf(outside)).execute()
    if (inside.length === 0) return
    await ctx.db
      .insertInto('grouping_groups')
      .values(inside.map((group_id) => ({ grouping_id: id, group_id })))
      .onConflict((conflict) => conflict.doNothing())
      .execute()
  })

export async function removeGrouping(ctx: Context, courseId: number, id: number): Promise<void> {
  await groupingIn(ctx, courseId, id)
  if (!(await deleteGrouping(ctx, id))) conflict('An activity or the course settings still use this grouping. Choose another there first.')
}

/** The ids of the groupings with these names. Those that are not there are made. Only inside alone(). */
export async function groupingsBy(ctx: Context, courseId: number, names: string[]): Promise<Map<string, number>> {
  const there = await groupingsOf(ctx, courseId)
  const ids = new Map(there.map((grouping) => [grouping.name, grouping.id]))
  const now = new Date()
  const missing = names.filter((name) => !ids.has(name)).map((name) => ({ course_id: courseId, name, created_at: now, updated_at: now }))
  if (missing.length > 0) for (const row of await ctx.db.insertInto('groupings').values(missing).returning(['id', 'name']).execute()) ids.set(row.name, row.id)
  return ids
}
