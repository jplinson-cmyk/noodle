import { audit } from '../core/audit.ts'
import type { Context } from '../core/context.ts'
import { keep, type SwitchedRole, type User } from '../core/session.ts'
import { type CourseRow, enrolmentsOf, me } from './facts.ts'

export type CourseRole = 'teacher' | 'assistant' | 'student'
export type { CourseRow, SwitchedRole }

type Site = Pick<User, 'site_role'>

export const isAdmin = (user: Site | null): boolean => user?.site_role === 'admin'
export const managesSite = (user: Site | null): boolean => user?.site_role === 'admin' || user?.site_role === 'manager'

/** The role of the enrolment, whatever is being tried out now. */
export const enrolledRole = async (ctx: Context, courseId: number): Promise<CourseRole | null> =>
  ((await enrolmentsOf(ctx, me(ctx))).find((enrolment) => enrolment.course_id === courseId)?.role as CourseRole | undefined) ?? null

/** Whether the person may try out a role here. Goes by the real role, so that they can come back. */
export const maySwitch = async (ctx: Context, courseId: number): Promise<boolean> => managesSite(ctx.user) || (await enrolledRole(ctx, courseId)) === 'teacher'

/** The role a teacher is trying out in this course, or null. It only ever takes rights away. */
export async function switchedRole(ctx: Context, course: Pick<CourseRow, 'id'>): Promise<SwitchedRole | null> {
  const role = ctx.session?.data.role_switch?.[course.id] ?? null
  // Someone who lost the right to teach meanwhile falls back to their own, smaller role.
  return role !== null && ctx.session?.user_id === ctx.user?.id && (await maySwitch(ctx, course.id)) ? role : null
}

/** Ask course.switchRole first. */
export async function startSwitch(ctx: Context, course: Pick<CourseRow, 'id'>, role: SwitchedRole): Promise<void> {
  await keep(ctx, { role_switch: { ...ctx.session?.data.role_switch, [course.id]: role } })
  await audit(ctx, 'role.switched', { subject: ['course', course.id], courseId: course.id, data: { role } })
}

export async function stopSwitch(ctx: Context, course: Pick<CourseRow, 'id'>): Promise<void> {
  const { [course.id]: _, ...rest } = ctx.session?.data.role_switch ?? {}
  await keep(ctx, { role_switch: rest })
}

/** The role this person acts in here: the one they are trying out, else the one of their enrolment. None in a deleted course. */
export async function roleIn(ctx: Context, course: Pick<CourseRow, 'id' | 'deleted_at'>): Promise<CourseRole | null> {
  if (course.deleted_at !== null) return null
  const switched = await switchedRole(ctx, course)
  if (switched !== null) return switched === 'guest' ? null : switched
  return enrolledRole(ctx, course.id)
}

export const canTeach = async (ctx: Context, course: Pick<CourseRow, 'id' | 'deleted_at'>): Promise<boolean> =>
  (await roleIn(ctx, course)) === 'teacher' || (managesSite(ctx.user) && course.deleted_at === null && (await switchedRole(ctx, course)) === null)

export const canMark = async (ctx: Context, course: Pick<CourseRow, 'id' | 'deleted_at'>): Promise<boolean> =>
  (await canTeach(ctx, course)) || (await roleIn(ctx, course)) === 'assistant'

export const learnsIn = async (ctx: Context, course: Pick<CourseRow, 'id' | 'deleted_at'>): Promise<boolean> => (await roleIn(ctx, course)) === 'student'

/** Separate groups in the course settings: only teachers see people outside their own groups. */
export const ownGroupsOnly = async (ctx: Context, course: Pick<CourseRow, 'id' | 'deleted_at' | 'group_mode'>): Promise<boolean> =>
  course.group_mode === 'separate' && !(await canTeach(ctx, course))
