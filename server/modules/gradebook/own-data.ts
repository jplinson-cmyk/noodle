import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import * as gradebook from '../../core/gradebook.ts'
import type { Reset } from '../../core/module.ts'
import { asPerson, grade as grades, onlyAllowed } from '../../rights/index.ts'

/** For "Your data": the marks and feedback this person may see now. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const person = await ctx.db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst()
  if (!person) return {}
  const all = await ctx.db
    .selectFrom('grades')
    .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
    .innerJoin('courses', 'courses.id', 'grade_items.course_id')
    .leftJoin('activities', 'activities.id', 'grade_items.activity_id')
    .select([
      'grades.grade_item_id',
      'grades.user_id',
      'grades.is_hidden',
      'grades.points',
      'grades.feedback',
      'courses.title as course',
      'grade_items.title',
      'activities.title as activity',
    ])
    .where('grades.user_id', '=', userId)
    .orderBy('grades.id')
    .execute()
  const theirs = asPerson(ctx, person)
  const seen = await onlyAllowed(all, (grade) => grades.view(theirs, grade))
  return { marks: seen.map((grade) => ({ course: grade.course, item: grade.title ?? grade.activity, points: grade.points, feedback: grade.feedback })) }
}

/** Every mark, also those in columns that were taken out. */
async function resetGrades({ db }: Context, course: Course): Promise<void> {
  await db
    .deleteFrom('grades')
    .where('grade_item_id', 'in', (eb) => eb.selectFrom('grade_items').select('id').where('course_id', '=', course.id))
    .execute()
}

async function resetItems(ctx: Context, course: Course): Promise<void> {
  for (const item of await gradebook.items(ctx, [course.id])) if (item.activity_id === null) await gradebook.deleteItem(ctx, item)
  const next = () => ctx.db.selectFrom('grade_categories').selectAll().where('course_id', '=', course.id).where('parent_id', 'is not', null).orderBy('id').executeTakeFirst()
  // One at a time: what was inside a deleted category has just moved.
  for (let category = await next(); category; category = await next()) await gradebook.deleteCategory(ctx, category)
}

export const resets: Reset[] = [
  { key: 'grades', label: 'Grades', run: resetGrades },
  { key: 'grade_items', label: 'Grade items and categories', run: resetItems },
]
