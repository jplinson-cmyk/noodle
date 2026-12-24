import type { Context } from '../core/context.ts'
import { type Answer, knownIf } from './answer.ts'
import * as course from './course.ts'
import { findCourse, finder, me, type Row } from './facts.ts'
import { canMark, learnsIn } from './roles.ts'

type GradeRow = Row<'grades', 'grade_item_id' | 'user_id' | 'is_hidden'>

const findItem = finder('grade item', (ctx, ids) =>
  ctx.db.selectFrom('grade_items').select(['id', 'course_id', 'is_visible']).where('id', 'in', ids).where('deleted_at', 'is', null).execute(),
)

export async function view(ctx: Context, grade: GradeRow): Promise<Answer> {
  const item = await findItem(ctx, grade.grade_item_id)
  const parent = item && (await findCourse(ctx, item.course_id))
  if (!parent) return 'missing'
  const seen = await course.view(ctx, parent)
  if (seen !== 'yes') return seen
  const released = grade.user_id === me(ctx) && item.is_visible && !grade.is_hidden && (await learnsIn(ctx, parent))
  return knownIf(released || (await canMark(ctx, parent)))
}

/** Nobody grades themselves. */
export async function update(ctx: Context, item: Row<'grade_items', 'course_id'>, studentId: number): Promise<Answer> {
  const parent = await findCourse(ctx, item.course_id)
  if (!parent) return 'missing'
  return (await canMark(ctx, parent)) && studentId !== me(ctx) ? 'yes' : course.refusal(ctx, parent)
}
