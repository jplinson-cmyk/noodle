import { rulesFor } from '../../core/availability.ts'
import type { Context } from '../../core/context.ts'
import type { Notice, NoticeType } from '../../core/notify.ts'
import { standings } from '../../core/standing.ts'
import type { Task } from './task.ts'

type Data = { activityId: number; courseId: number }

/** Who may still open the assignment. Asked when the notice goes out. */
async function stillSee(ctx: Context, userIds: number[], data: Record<string, unknown>): Promise<number[]> {
  const { activityId, courseId } = data as Data
  const rules = await rulesFor(ctx, [courseId], userIds)
  return userIds.filter((id) => rules.state({ id: activityId, course_id: courseId }, id) !== 'hidden')
}

async function stillMark(ctx: Context, userIds: number[], data: Record<string, unknown>): Promise<number[]> {
  const { courseId } = data as Data
  const standing = await standings(ctx, [courseId], userIds)
  return userIds.filter((id) => standing(courseId, id).marks)
}

export const notices: NoticeType[] = [
  { key: 'assignment.received', group: 'Assignment', label: 'Work handed in by students', staff: true, still: stillMark },
  { key: 'assignment.marking_due', group: 'Assignment', label: 'Marking due soon', staff: true, still: stillMark },
  { key: 'assignment.due', group: 'Assignment', label: 'Work due soon', still: stillSee },
  { key: 'assignment.returned', group: 'Assignment', label: 'Work returned to you', still: stillSee },
]

/** They carry a link only: never a mark, feedback, or the name of a student, who may be anonymous. */
const about = ({ activity, course }: Pick<Task, 'activity' | 'course'>, type: string, title: string, url: string): Notice => ({
  type,
  title,
  url,
  courseId: course.id,
  data: { activityId: activity.id, courseId: course.id } satisfies Data,
  mail: { lines: [title, `Course: ${course.title}`], button: 'Open the assignment' },
})
const page = ({ activity }: Pick<Task, 'activity'>) => `/activities/${activity.id}`

export const received = (task: Task, late: boolean): Notice =>
  about(task, 'assignment.received', `${late ? 'Late work' : 'Work'} was handed in for "${task.activity.title}"`, `${page(task)}/submissions`)

export const returned = (task: Task): Notice => about(task, 'assignment.returned', `"${task.activity.title}" was returned to you for another try`, page(task))

/** Once for each deadline, and for each date to grade by. */
export const due = (task: Task, deadline: Date): Notice => ({
  ...about(task, 'assignment.due', `"${task.activity.title}" is due within 24 hours`, page(task)),
  once: `${task.activity.id} ${deadline.getTime()}`,
})
export const markingDue = (task: Task, by: Date): Notice => ({
  ...about(task, 'assignment.marking_due', `Work for "${task.activity.title}" is still waiting to be marked`, `${page(task)}/submissions`),
  once: `${task.activity.id} ${by.getTime()}`,
})
