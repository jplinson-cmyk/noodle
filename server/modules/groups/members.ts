import type { Context } from '../../core/context.ts'
import { addMembers, removeMembers } from '../../core/groups.ts'
import { groupIn } from './groups.ts'

/** Everyone in the course: who is in this group, and in how many groups of the course each one is. */
export async function readMembers(ctx: Context, course: { id: number; code: string }, groupId: number) {
  const group = await groupIn(ctx, course.id, groupId)
  const [people, memberships] = await Promise.all([
    ctx.db
      .selectFrom('enrolments')
      .innerJoin('users', 'users.id', 'enrolments.user_id')
      .select(['users.id', 'users.name', 'users.email', 'enrolments.role'])
      .where('enrolments.course_id', '=', course.id)
      .where('enrolments.ended_at', 'is', null)
      .orderBy('users.name')
      .orderBy('users.id')
      .execute(),
    ctx.db.selectFrom('group_members').innerJoin('groups', 'groups.id', 'group_members.group_id').select(['group_id', 'user_id']).where('course_id', '=', course.id).execute(),
  ])
  const counts = Map.groupBy(memberships, (membership) => membership.user_id)
  const inside = new Set(memberships.filter((membership) => membership.group_id === groupId).map((membership) => membership.user_id))
  return {
    course: { id: course.id, code: course.code },
    group: { id: group.id, name: group.name },
    people: people.map((person) => ({ ...person, groups: counts.get(person.id)?.length ?? 0, inside: inside.has(person.id) })),
  }
}

export const add = async (ctx: Context, courseId: number, groupId: number, people: number[]) => addMembers(ctx, await groupIn(ctx, courseId, groupId), people)
export const remove = async (ctx: Context, courseId: number, groupId: number, people: number[]) => removeMembers(ctx, await groupIn(ctx, courseId, groupId), people)
