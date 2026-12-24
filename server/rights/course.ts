import { allowsSelf, tracksCompletion } from '../core/completion.ts'
import type { Context } from '../core/context.ts'
import { settings } from '../core/settings.ts'
import { time } from '../core/time.ts'
import type { Answer } from './answer.ts'
import { type CourseRow, hasStarted } from './facts.ts'
import { readsAsGuest, welcomesGuests } from './guests.ts'
import { acceptsKey, type SelfEnrolCourse, selfClosedBecause } from './joining.ts'
import { canMark, canTeach, learnsIn, managesSite, maySwitch, switchedRole } from './roles.ts'

/** 'missing' when the person may not know the course exists, otherwise 'no'. */
export const refusal = async (ctx: Context, course: CourseRow | undefined): Promise<Answer> => {
  const seen = course ? await view(ctx, course) : 'missing'
  return seen === 'yes' ? 'no' : seen
}

const when = async (ctx: Context, course: CourseRow | undefined, allowed: boolean): Promise<Answer> => (allowed ? 'yes' : refusal(ctx, course))

export const create = async (ctx: Context): Promise<Answer> => (managesSite(ctx.user) ? 'yes' : 'no')

const remove = (ctx: Context, course: CourseRow): Promise<Answer> => when(ctx, course, managesSite(ctx.user))

export { remove as delete }

export const restore = async (ctx: Context, _course: CourseRow): Promise<Answer> => (managesSite(ctx.user) ? 'yes' : 'missing')

export async function seeInCatalogue(ctx: Context, course: CourseRow): Promise<Answer> {
  if (course.deleted_at !== null || ctx.user === null) return 'missing'
  const listed = course.is_published && (course.self_enrolment || (await learnsIn(ctx, course)) || (await welcomesGuests(ctx, course)))
  return listed || (await canMark(ctx, course)) ? 'yes' : 'missing'
}

export async function view(ctx: Context, course: CourseRow): Promise<Answer> {
  if (course.deleted_at !== null || ctx.user === null) return 'missing'
  if (await canMark(ctx, course)) return 'yes'
  // A teacher trying out another role may also look at a draft.
  if ((await readsAsGuest(ctx, course)) || (await switchedRole(ctx, course)) !== null) return 'yes'
  if (!(await learnsIn(ctx, course))) {
    return (await seeInCatalogue(ctx, course)) === 'yes' ? { no: 'Join this course to see what is inside.' } : 'missing'
  }
  if (!course.is_published) return 'missing'
  return hasStarted(course) ? 'yes' : { no: `This course starts on ${await time.show(ctx, course.starts_at)}.` }
}

/** Settings, publishing, sections and activity order. */
export const update = async (ctx: Context, course: CourseRow): Promise<Answer> => when(ctx, course, await canTeach(ctx, course))

/**
 * People still listed in the course have nothing to join, suspended ones too. Someone unenrolled may join again:
 * suspend them to keep them out.
 */
export async function selfEnrol(ctx: Context, course: CourseRow & SelfEnrolCourse, key: string | null = null): Promise<Answer> {
  if (course.deleted_at !== null || !course.is_published || !course.self_enrolment || ctx.user === null) return 'missing'
  if ((await selfClosedBecause(ctx, course)) !== null || !(await acceptsKey(ctx, course, key))) return 'no'
  const listed = await ctx.db
    .selectFrom('enrolments')
    .select('id')
    .where('course_id', '=', course.id)
    .where('user_id', '=', ctx.user.id)
    .where('ended_at', 'is', null)
    .executeTakeFirst()
  return listed ? 'no' : 'yes'
}

const staff = async (ctx: Context, course: CourseRow): Promise<Answer> => when(ctx, course, await canMark(ctx, course))

export { staff as viewGradebook, staff as viewGroups, staff as viewParticipants, staff as viewReports }

/** The class list: staff see everything, students only names, roles and groups, and only if the site allows it. */
export const seeParticipants = async (ctx: Context, course: CourseRow): Promise<Answer> =>
  (await learnsIn(ctx, course)) && (await settings.get(ctx, 'students_see_participants')) ? view(ctx, course) : staff(ctx, course)

export const manageGroups = update
/** Logs say who did what and when, so they are for teachers, not assistants. */
export const viewLogs = update

/** Goes by the real role, so someone trying out a role can come back. */
export const switchRole = async (ctx: Context, course: CourseRow): Promise<Answer> => when(ctx, course, await maySwitch(ctx, course.id))

export const viewOwnGrades = async (ctx: Context, course: CourseRow): Promise<Answer> => ((await learnsIn(ctx, course)) ? view(ctx, course) : refusal(ctx, course))

/** The gradebook page, which a teacher can switch off for students in the course settings. */
export const viewOwnGradebook = async (ctx: Context, course: CourseRow): Promise<Answer> => (course.show_grades ? viewOwnGrades(ctx, course) : refusal(ctx, course))

/** A copy is a new course, so it takes both. */
export const copy = async (ctx: Context, course: CourseRow): Promise<Answer> => ((await create(ctx)) === 'yes' ? update(ctx, course) : refusal(ctx, course))

/** The student's page about what finishes the course, when a teacher has set conditions. */
export const viewOwnCompletion = async (ctx: Context, course: CourseRow): Promise<Answer> =>
  course.completion_criteria !== null && (await learnsIn(ctx, course)) && (await tracksCompletion(ctx, course)) ? view(ctx, course) : refusal(ctx, course)

/** "I have finished this course", where the conditions ask the student to say so. */
export const completeSelf = async (ctx: Context, course: CourseRow): Promise<Answer> => ((await allowsSelf(ctx, course)) ? viewOwnCompletion(ctx, course) : refusal(ctx, course))
