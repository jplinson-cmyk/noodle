import type { Context } from '../core/context.ts'
import { type Answer, knownIf } from './answer.ts'
import { type CourseRow, findCourse, type Row } from './facts.ts'
import { canTeach, managesSite } from './roles.ts'

type BadgeRow = Row<'badges', 'course_id' | 'status'>

/** A badge is made to be shown, so everyone signed in may see one that has left the draft stage. */
export const view = async (ctx: Context, badge: BadgeRow): Promise<Answer> => (ctx.user !== null && badge.status !== 'draft' ? 'yes' : manage(ctx, badge))

export const create = async (ctx: Context, course: CourseRow | null = null): Promise<Answer> => knownIf(course ? await canTeach(ctx, course) : managesSite(ctx.user))

/** Edit, switch on and off, and give by hand. */
export async function manage(ctx: Context, badge: BadgeRow): Promise<Answer> {
  if (badge.course_id === null) return create(ctx)
  const course = await findCourse(ctx, badge.course_id)
  return course ? create(ctx, course) : 'missing'
}
