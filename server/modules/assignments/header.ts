import { activityTypeOf } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { findStaffTask, type Task } from './task.ts'

/** The pages of an assignment that only its teachers have. */
export const teacherLinks = ({ activity, assignment }: Pick<Task, 'activity' | 'assignment'>) => [
  ...(assignment.grading_method === 'simple' ? [] : [{ label: 'Advanced grading', url: `/activities/${activity.id}/grading-form` }]),
  { label: 'Overrides', url: `/activities/${activity.id}/assignment-overrides` },
]

/** The top of the pages behind an assignment, which are all for staff: where it stands, and the pages beside it. */
export async function header(ctx: Context, activityId: number) {
  const task = await findStaffTask(ctx, activityId)
  const { activity, course, teaches } = task
  const section = await ctx.db
    .selectFrom('sections')
    .leftJoin('activities as parent', 'parent.id', 'sections.parent_activity_id')
    .leftJoin('sections as around', 'around.id', 'parent.section_id')
    .select((eb) => [eb.fn.coalesce('around.id', 'sections.id').as('id'), eb.fn.coalesce('around.title', 'sections.title').as('title')])
    .where('sections.id', '=', activity.section_id)
    .executeTakeFirstOrThrow()
  const { label, icon, category } = activityTypeOf(activity)
  const at = `/activities/${activity.id}`
  return {
    title: activity.title,
    icon,
    category,
    course: { id: course.id, code: course.code },
    section,
    links: [
      { label, url: at },
      ...(teaches ? [{ label: 'Settings', url: `${at}/edit` }] : []),
      { label: 'Submissions', url: `${at}/submissions` },
      ...(teaches ? teacherLinks(task) : []),
    ],
  }
}
