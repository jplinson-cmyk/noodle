import { makeTree, totals } from '../../shared/grades.ts'
import type { Context } from './context.ts'
import { oneOf, visibleToStudents } from './standing.ts'

/** What people may already know about their marks: nothing here gives away a mark that is still hidden. */
export type ReleasedMarks = {
  /** The mark as a percentage, from the lowest to the highest one possible. Null without a released mark. */
  percent(gradeItemId: number, userId: number): number | null
  /** Null without a released mark, and always when the item has no pass mark. */
  passed(activityId: number, userId: number): boolean | null
  /** The course total from released marks, as a percentage. Only when asked for with `withTotals`. */
  total(courseId: number, userId: number): number | null
}

/** For many people at once, in two or three queries. */
export async function releasedMarks(ctx: Context, courseIds: number[], userIds: number[], withTotals: boolean): Promise<ReleasedMarks> {
  const items = await ctx.db
    .selectFrom('grade_items')
    .leftJoin('activities', 'activities.id', 'grade_items.activity_id')
    .select(['grade_items.id', 'grade_items.course_id', 'grade_items.activity_id', 'grade_items.category_id', 'grade_items.position', 'grade_items.type'])
    .select(['grade_items.min_points', 'grade_items.max_points', 'grade_items.pass_points', 'grade_items.weight', 'grade_items.extra_credit'])
    .select(visibleToStudents().as('listed'))
    .where('grade_items.course_id', '=', oneOf(courseIds))
    .where('grade_items.deleted_at', 'is', null)
    .where('grade_items.is_visible', '=', true)
    .where('grade_items.type', '!=', 'none')
    .where((eb) => eb.or([eb('grade_items.activity_id', 'is', null), eb.and([eb('activities.id', 'is not', null), eb('activities.deleted_at', 'is', null)])]))
    .execute()
  const [grades, categories] = await Promise.all([
    ctx.db
      .selectFrom('grades')
      .select(['grade_item_id', 'user_id', 'points', 'excluded', 'is_hidden'])
      .where('grade_item_id', '=', oneOf(items.map((item) => item.id)))
      .where('user_id', '=', oneOf(userIds))
      .execute(),
    withTotals ? ctx.db.selectFrom('grade_categories').selectAll().where('course_id', '=', oneOf(courseIds)).execute() : [],
  ])

  const byItem = new Map(items.map((item) => [item.id, item]))
  const byActivity = new Map(items.map((item) => [item.activity_id, item]))
  const marks = new Map(grades.map((grade) => [`${grade.grade_item_id} ${grade.user_id}`, grade]))
  const mark = (itemId: number | undefined, userId: number) => {
    const grade = marks.get(`${itemId} ${userId}`)
    return grade?.is_hidden ? undefined : grade
  }

  return {
    percent(gradeItemId, userId) {
      const points = mark(gradeItemId, userId)?.points ?? null
      const item = byItem.get(gradeItemId)
      return points === null || !item ? null : (100 * (points - item.min_points)) / (item.max_points - item.min_points)
    },
    passed(activityId, userId) {
      const item = byActivity.get(activityId)
      const points = mark(item?.id, userId)?.points ?? null
      return points === null || !item || item.pass_points === null ? null : points >= item.pass_points
    },
    total(courseId, userId) {
      const own = (itemId: number) => marks.get(`${itemId} ${userId}`)
      // A hidden activity is left out unless the person already has a mark, and so is an item hidden for them alone.
      const counted = items.filter((item) => item.course_id === courseId && !own(item.id)?.is_hidden && (item.activity_id === null || item.listed || own(item.id)?.points != null))
      const tree = makeTree(
        categories.filter((category) => category.course_id === courseId),
        counted,
      )
      return totals(tree, Object.fromEntries(counted.map((item) => [item.id, own(item.id)]))).percent
    },
  }
}
