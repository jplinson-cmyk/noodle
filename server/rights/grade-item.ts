import type { Context } from '../core/context.ts'
import type { Answer } from './answer.ts'
import { refusal } from './course.ts'
import { type CourseRow, findCourse, type Row } from './facts.ts'
import { canTeach } from './roles.ts'

export const create = async (ctx: Context, course: CourseRow | undefined): Promise<Answer> => {
  if (!course) return 'missing'
  return (await canTeach(ctx, course)) ? 'yes' : refusal(ctx, course)
}

export const update = async (ctx: Context, item: Row<'grade_items', 'course_id'>): Promise<Answer> => create(ctx, await findCourse(ctx, item.course_id))
export { update as delete }
