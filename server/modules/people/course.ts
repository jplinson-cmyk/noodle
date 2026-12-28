import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { hit, waitFor } from '../../core/limits.ts'
import {
  type Answer,
  allow,
  type CourseRow,
  guests,
  isYes,
  joining,
  activity as onActivity,
  course as rights,
  type SwitchedRole,
  startSwitch,
  stopSwitch,
  switchedRole,
} from '../../rights/index.ts'
import { activityVisited, courseVisited } from '../home/visits.ts'

/** The course, after asking for a right to it. */
export async function openCourse(ctx: Context, id: number, right: (ctx: Context, course: CourseRow) => Promise<Answer>): Promise<Course> {
  const course = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst())
  allow(await right(ctx, course))
  return course
}

/** For the strip above the pages of a course: the role somebody tries out, or that they read as a guest. */
export async function standing(ctx: PersonContext, courseId: number): Promise<{ trying: SwitchedRole | null; guest: boolean; canJoin: boolean }> {
  const course = await openCourse(ctx, courseId, rights.view)
  const trying = await switchedRole(ctx, course)
  const guest = trying === null && (await guests.readsAsGuest(ctx, course))
  return { trying, guest, canJoin: guest && (await joining.selfClosedBecause(ctx, course)) === null }
}

/** For the page where somebody chooses a role. */
export async function rolePage(ctx: PersonContext, courseId: number) {
  const course = await openCourse(ctx, courseId, rights.switchRole)
  return { course: { id: course.id, code: course.code }, trying: await switchedRole(ctx, course) }
}

export async function tryRole(ctx: PersonContext, courseId: number, role: SwitchedRole | null): Promise<void> {
  const course = await openCourse(ctx, courseId, rights.switchRole)
  if (role) await startSwitch(ctx, course, role)
  else await stopSwitch(ctx, course)
}

/**
 * After the page of a course (activityId null) or of an activity was shown: "Last access to course", "Recently accessed items"
 * and the order of My courses go by it. At most once in five minutes for each page and person.
 */
export async function noteVisit(ctx: PersonContext, courseId: number, activityId: number | null): Promise<void> {
  const course = await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).executeTakeFirst()
  if (!course || !isYes(await rights.view(ctx, course))) return
  const key = `visit|${courseId}|${activityId}|${ctx.user.id}`
  if (waitFor(key, 1) > 0) return
  if (activityId === null) {
    await courseVisited(ctx, courseId)
    await audit(ctx, 'course.viewed', { subject: ['course', courseId], courseId })
  } else {
    const activity = await ctx.db.selectFrom('activities').selectAll().where('id', '=', activityId).where('course_id', '=', courseId).executeTakeFirst()
    if (!activity || !isYes(await onActivity.view(ctx, activity))) return
    await activityVisited(ctx, activity)
  }
  hit(key, 300)
  await ctx.db.updateTable('enrolments').set({ last_accessed_at: new Date() }).where('course_id', '=', courseId).where('user_id', '=', ctx.user.id).execute()
}
