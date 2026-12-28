import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import * as gradebook from '../../core/gradebook.ts'
import { currentEnrolments } from '../../rights/index.ts'

/** What both ways to send scores share. */

/** Only the students of the course can get one. */
export const learners = (ctx: Context, { course_id }: Pick<Activity, 'course_id'>) =>
  currentEnrolments(ctx).select('enrolments.user_id').where('enrolments.course_id', '=', course_id).where('enrolments.role', '=', 'student')

/** share: from 0 to 1, or null to take the mark back. The column comes back when it was taken out while the tool sent no grades. */
export async function give(ctx: Context, activity: Activity, studentId: number, share: number | null, feedback: string | null = null): Promise<void> {
  const item = await gradebook.openColumn(ctx, activity)
  await gradebook.record(ctx, item, studentId, share === null ? null : share * item.max_points, { feedback })
}
