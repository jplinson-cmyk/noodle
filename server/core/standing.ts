import { type SqlBool, sql } from 'kysely'
import { managesSite, switchedRole } from '../rights/roles.ts'
import type { Context } from './context.ts'

/** column = oneOf(ids). Unlike `in`, it takes an empty list and any number of ids. */
export const oneOf = (ids: number[]) => sql<number>`any(${ids}::bigint[])`

/** For .where() on 'enrolments': those that give access now. */
export const isCurrent = () => sql<SqlBool>`(
  enrolments.ended_at is null and enrolments.status = 'active' and enrolments.method_enabled
  and (enrolments.starts_at is null or enrolments.starts_at <= ${new Date()})
  and (enrolments.ends_at is null or enrolments.ends_at > ${new Date()}))`

/** For .where() on 'activities': what students in general may see, open yet or not. A hidden section hides the subsections in it. */
export const visibleToStudents = () => sql<SqlBool>`(
  activities.deleted_at is null and activities.is_visible
  and exists (
    select from sections s
    left join activities parent on parent.id = s.parent_activity_id and parent.deleted_at is null
    left join sections around on around.id = parent.section_id and around.deleted_at is null
    where s.id = activities.section_id and s.deleted_at is null and s.is_visible
      and (s.parent_activity_id is null or (parent.is_visible and around.is_visible)))
  and exists (
    select from courses c
    where c.id = activities.course_id and c.deleted_at is null and c.is_published and (c.starts_at is null or c.starts_at <= ${new Date()})))`

/** What somebody is in a course. marks: teachers, assistants and site managers. A manager can learn too. */
export type Standing = { teaches: boolean; marks: boolean; learns: boolean }

/** For many people at once in two queries. Whoever asks and tries out a role has that role. */
export async function standings(ctx: Context, courseIds: number[], userIds: number[]): Promise<(courseId: number, userId: number) => Standing> {
  const [users, enrolments, ...switched] = await Promise.all([
    ctx.db.selectFrom('users').select(['id', 'site_role']).where('id', '=', oneOf(userIds)).execute(),
    ctx.db
      .selectFrom('enrolments')
      .select(['course_id', 'user_id', 'role'])
      .where('course_id', '=', oneOf(courseIds))
      .where('user_id', '=', oneOf(userIds))
      .where(isCurrent())
      .execute(),
    ...courseIds.map((id) => switchedRole(ctx, { id })),
  ])
  const managers = new Set(users.filter(managesSite).map((user) => user.id))
  const roles = new Map(enrolments.map((row) => [`${row.course_id} ${row.user_id}`, row.role]))

  return (courseId, userId) => {
    const trying = userId === ctx.user?.id ? switched[courseIds.indexOf(courseId)] : null
    const role = trying ?? roles.get(`${courseId} ${userId}`)
    const teaches = role === 'teacher' || (managers.has(userId) && !trying)
    return { teaches, marks: teaches || role === 'assistant', learns: role === 'student' }
  }
}
