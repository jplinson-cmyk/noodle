import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { courseChoices } from '../../core/groups.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { ownGroupsOnly } from '../../rights/roles.ts'
import { groupingsOf, linksIn } from './groupings.ts'
import { head } from './groups.ts'

/** Every group with its members, and who has no group. 0: no filter. */
export async function readOverview(ctx: Context, course: Course, filter: { grouping: number; group: number }) {
  const all = await courseChoices(ctx, course)
  const ids = all.map((group) => group.id)
  const [groupings, links, members] = await Promise.all([
    groupingsOf(ctx, course.id),
    linksIn(ctx, course.id),
    ctx.db
      .selectFrom('group_members')
      .innerJoin('users', 'users.id', 'group_members.user_id')
      .select(['group_id', 'users.name'])
      .where('group_id', '=', oneOf(ids))
      .orderBy('users.name')
      .orderBy('users.id')
      .execute(),
  ])
  const inside = new Set(links.map((link) => `${link.grouping_id} ${link.group_id}`))
  const people = Map.groupBy(members, (member) => member.group_id)
  const groups = all.filter((group) => (!filter.group || group.id === filter.group) && (!filter.grouping || inside.has(`${filter.grouping} ${group.id}`)))
  // Someone who reaches only their own groups does not reach people without one.
  const complete = !filter.group && !filter.grouping && !(await ownGroupsOnly(ctx, course))
  const without = complete
    ? await ctx.db
        .selectFrom('enrolments')
        .innerJoin('users', 'users.id', 'enrolments.user_id')
        .select('users.name')
        .where('enrolments.course_id', '=', course.id)
        .where(isCurrent())
        .where('users.id', 'not in', (eb) => eb.selectFrom('group_members').select('user_id').where('group_id', '=', oneOf(ids)))
        .orderBy('users.name')
        .orderBy('users.id')
        .execute()
    : null

  return {
    course: await head(ctx, course),
    choices: { groupings: groupings.map(({ id, name }) => ({ id, name })), groups: all.map(({ id, name }) => ({ id, name })) },
    groups: groups.map(({ id, name }) => ({
      id,
      name,
      groupings: groupings.filter((grouping) => inside.has(`${grouping.id} ${id}`)).map((grouping) => grouping.name),
      people: (people.get(id) ?? []).map((member) => member.name),
    })),
    without: without?.map((person) => person.name) ?? null,
  }
}
