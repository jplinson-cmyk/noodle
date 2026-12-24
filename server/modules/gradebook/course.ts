import type { Course } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { courseChoices, reaches } from '../../core/groups.ts'
import { allow, gradeItem, grade as grades, isYes, course as rights } from '../../rights/index.ts'

/** What every page of the gradebook asks first. */

export const findCourse = async (ctx: Context, id: number): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst())

/** For teachers and assistants. */
export async function markedCourse(ctx: PersonContext, id: number): Promise<Course> {
  const course = await findCourse(ctx, id)
  allow(await rights.viewGradebook(ctx, course))
  return course
}

/** For those who decide what is in the gradebook: teachers, not assistants. */
export async function managedCourse(ctx: PersonContext, id: number): Promise<Course> {
  const course = await findCourse(ctx, id)
  allow(await gradeItem.create(ctx, course))
  return course
}

/** What the top of every page of staff shows. */
export async function about(ctx: PersonContext, courseId: number) {
  const course = await markedCourse(ctx, courseId)
  return {
    canManage: isYes(await gradeItem.create(ctx, course)),
    /** Empty when the course does not work in groups. */
    groups: course.group_mode === 'none' ? [] : (await courseChoices(ctx, course)).map(({ id, name }) => ({ id, name })),
  }
}

/** One grade that the reader may change. Another course, somebody who left and a student outside the reader's groups are a 404. */
export async function cellOf(ctx: PersonContext, course: Course, itemId: number, studentId: number) {
  const item = await gradebook.findItem(ctx, itemId, course.id)
  const student = found(
    await ctx.db
      .selectFrom('users')
      .select(['id', 'name'])
      .where('id', '=', studentId)
      .where(await gradebook.studentsWhere(ctx, course, 'users.id'))
      .executeTakeFirst(),
  )
  if (item.activity && !(await reaches(ctx, item.activity, student.id))) missing()
  allow(await grades.update(ctx, item, student.id))
  return { item, student }
}

/** What a menu of grade items shows. An item of the type "none" holds nothing. */
export const itemChoices = (items: gradebook.Item[]) => items.filter((item) => item.type !== 'none').map((item) => ({ id: item.id, title: gradebook.itemTitle(item) }))
