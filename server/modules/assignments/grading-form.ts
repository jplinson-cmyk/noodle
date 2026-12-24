import { FORM_OPTIONS, type FormMethod, GRADING_METHODS, type GuideData, type RubricData } from '../../../shared/advanced-grading.ts'
import { findForm, isUsed, saveForm } from '../../core/advanced-grading.ts'
import type { PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { itemFor } from '../../core/gradebook.ts'
import { findOwnTask } from './task.ts'

/** "Advanced grading": choose the method and write the rubric or marking guide. */
export async function gradingForm(ctx: PersonContext, activityId: number) {
  const { activity, assignment, course } = await findOwnTask(ctx, activityId)
  const item = await itemFor(ctx, activity)
  const method = assignment.grading_method as keyof typeof GRADING_METHODS
  const form = method === 'simple' ? null : await findForm(ctx, activityId, method)
  return {
    title: activity.title,
    courseId: course.id,
    method,
    maxPoints: item.max_points,
    status: form?.status ?? null,
    isUsed: form !== null && (await isUsed(ctx, form)),
    form: {
      name: form?.name ?? GRADING_METHODS[method],
      description: form?.description ?? '',
      options: form?.options ?? FORM_OPTIONS,
      criteria: form?.criteria ?? [],
      comments: form?.comments ?? [],
    },
  }
}

/** Switching keeps both forms, so going back brings the old one back. */
export async function setMethod(ctx: PersonContext, activityId: number, method: keyof typeof GRADING_METHODS): Promise<void> {
  const { activity } = await findOwnTask(ctx, activityId)
  if (method !== 'simple' && (await itemFor(ctx, activity)).type !== 'value') fieldErrors({ method: 'A rubric or guide needs an assignment that is graded with points.' })
  await ctx.db.updateTable('assignments').set({ grading_method: method, updated_at: new Date() }).where('activity_id', '=', activityId).execute()
}

export async function save(ctx: PersonContext, activityId: number, method: FormMethod, data: RubricData | GuideData): Promise<void> {
  await findOwnTask(ctx, activityId)
  await saveForm(ctx, activityId, method, data)
}
