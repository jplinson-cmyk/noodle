import type { Context } from '../core/context.ts'
import type { Answer } from './answer.ts'
import { refusal } from './course.ts'
import { type CourseRow, findCourse, type Row } from './facts.ts'
import { methodSettings } from './guests.ts'
import { type CourseRole, canTeach, managesSite } from './roles.ts'

type EnrolmentRow = Row<'enrolments', 'course_id' | 'role' | 'user_id'>

/** Only people who manage the site make or unmake teachers. */
async function manages(ctx: Context, course: CourseRow | undefined, role: string): Promise<Answer> {
  if (!course) return 'missing'
  return (await canTeach(ctx, course)) && (role !== 'teacher' || managesSite(ctx.user)) ? 'yes' : refusal(ctx, course)
}

export const create = (ctx: Context, course: CourseRow, role: CourseRole): Promise<Answer> => manages(ctx, course, role)

/** Both the old and the new role count, so a teacher cannot make or unmake a teacher. */
export async function update(ctx: Context, enrolment: EnrolmentRow, role: CourseRole): Promise<Answer> {
  const old = await end(ctx, enrolment)
  if (old !== 'yes') return old
  if (role !== enrolment.role && role !== 'student') {
    const person = await ctx.db.selectFrom('users').select(['email_verified_at', 'first_login_at']).where('id', '=', enrolment.user_id).executeTakeFirst()
    if (person && claimsAddress(person)) {
      return { no: 'This person has not confirmed their email address yet, so the account may belong to somebody else.' }
    }
  }
  return manages(ctx, await findCourse(ctx, enrolment.course_id), role)
}

/**
 * Uses the site, but has not confirmed the address on the account, so it may belong to somebody else. Nobody gives such
 * an account a role. People who were invited have never signed in, so they are not meant here.
 */
export const claimsAddress = (person: Row<'users', 'email_verified_at' | 'first_login_at'>): boolean => person.email_verified_at === null && person.first_login_at !== null

/** Switching, changing or deleting a method does the same to everyone in it, so one with teachers counts as a teacher. */
export const changeMethod = async (ctx: Context, method: Row<'enrolment_methods', 'id' | 'course_id' | 'type' | 'settings'>): Promise<Answer> =>
  manages(ctx, await findCourse(ctx, method.course_id), (await hasTeachers(ctx, method)) ? 'teacher' : 'student')

export const end = async (ctx: Context, enrolment: Pick<EnrolmentRow, 'course_id' | 'role'>): Promise<Answer> =>
  manages(ctx, await findCourse(ctx, enrolment.course_id), enrolment.role)

/** Teachers are in the course through this method, or would come in. */
async function hasTeachers(ctx: Context, method: Row<'enrolment_methods', 'id' | 'course_id' | 'type' | 'settings'>): Promise<boolean> {
  if (methodSettings(method).role === 'teacher') return true
  let teachers = ctx.db
    .selectFrom('enrolments')
    .select('id')
    .where('course_id', '=', method.course_id)
    .where('method', '=', method.type)
    .where('role', '=', 'teacher')
    .where('ended_at', 'is', null)
    .limit(1)
  if (method.type === 'cohort') teachers = teachers.where('method_id', '=', method.id)
  return (await teachers.executeTakeFirst()) !== undefined
}
