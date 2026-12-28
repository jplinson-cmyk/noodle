import { type Activity, type Course, findActivity, type Section } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { activity as activityRights, allow, course as courseRights } from '../../rights/index.ts'

export const courseOf = async (ctx: Context, courseId: number): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).where('deleted_at', 'is', null).executeTakeFirst())

export async function placeOf(ctx: Context, activityId: number): Promise<{ activity: Activity; course: Course }> {
  const activity = await findActivity(ctx, activityId)
  return { activity, course: await courseOf(ctx, activity.course_id) }
}

export async function courseToChange(ctx: Context, courseId: number): Promise<Course> {
  const course = await courseOf(ctx, courseId)
  allow(await courseRights.update(ctx, course))
  return course
}

/** place: anything that holds activities, so the inside of a subsection too, which otherwise goes with its activity. */
export async function sectionToChange(ctx: Context, sectionId: number, kind: 'section' | 'place' | 'deleted' = 'section'): Promise<{ section: Section; course: Course }> {
  const section = found(
    await ctx.db
      .selectFrom('sections')
      .selectAll()
      .where('id', '=', sectionId)
      .where('deleted_at', kind === 'deleted' ? 'is not' : 'is', null)
      .executeTakeFirst(),
  )
  const course = await courseToChange(ctx, section.course_id)
  if (kind !== 'place' && section.parent_activity_id !== null) missing()
  return { section, course }
}

export async function activityToChange(ctx: Context, activityId: number, courseId?: number): Promise<Activity> {
  const activity = await findActivity(ctx, activityId, courseId)
  allow(await activityRights.update(ctx, activity))
  return activity
}
