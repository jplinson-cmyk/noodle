import type { CompletionRule } from '../../../shared/course.ts'
import { type Activity, activityTypeOf, type Course } from '../../core/activities.ts'
import { tracksCompletion } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { releasedMarks } from '../../core/released-marks.ts'
import { oneOf } from '../../core/standing.ts'
import { canMark, learnsIn, switchedRole } from '../../rights/index.ts'

/** What the completion control says about each of these activities to the reader. Null: nothing to say. */
export async function completionViews(ctx: PersonContext, course: Course, activities: Activity[]) {
  const tracked = activities.filter((activity) => activity.completion_rule !== 'none')
  const learner = await learnsIn(ctx, course)
  if (tracked.length === 0 || !(await tracksCompletion(ctx, course)) || !(learner || (await canMark(ctx, course)))) return () => null

  const [done, marks, trying] = await Promise.all([
    ctx.db
      .selectFrom('activity_completions')
      .select('activity_id')
      .where('user_id', '=', ctx.user.id)
      .where('activity_id', '=', oneOf(tracked.map((activity) => activity.id)))
      .execute(),
    tracked.some((activity) => activity.completion_rule === 'passed') ? releasedMarks(ctx, [course.id], [ctx.user.id], false) : null,
    switchedRole(ctx, course),
  ])
  const finished = new Set(learner ? done.map((row) => row.activity_id) : [])

  /** canOpen: nobody ticks what they cannot open. */
  return (activity: Activity, canOpen: boolean) => {
    const rule = activity.completion_rule as CompletionRule
    if (rule === 'none') return null
    const isDone = finished.has(activity.id)
    return {
      rule,
      label: activityTypeOf(activity).completionLabel(rule),
      learner,
      done: isDone,
      // Only by a mark the student can see.
      failed: learner && !isDone && rule === 'passed' && marks?.passed(activity.id, ctx.user.id) === false,
      canTick: learner && rule === 'manual' && canOpen && trying === null,
      showsCondition: !learner || course.show_completion_conditions,
      expectedAt: activity.expected_completion_at,
    }
  }
}
