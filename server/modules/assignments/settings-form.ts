import { categoryOptions } from '../../../shared/grades.ts'
import type { PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import { scalesFor, tree } from '../../core/gradebook.ts'
import { activity as activityRight, allow } from '../../rights/index.ts'
import { findOwnTask } from './task.ts'
import { isUsed } from './type.ts'

/** What the settings of an assignment offer to choose from. activityId null: it is still being made. */
export async function settingsForm(ctx: PersonContext, courseId: number, activityId: number | null) {
  const task = activityId === null ? null : await findOwnTask(ctx, activityId)
  if (task && task.course.id !== courseId) missing()
  const course = task?.course ?? found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).where('deleted_at', 'is', null).executeTakeFirst())
  if (!task) allow(await activityRight.create(ctx, course))
  return {
    files: task ? (await files.of(ctx, 'activity', task.activity.id, 'content')).map(files.view) : [],
    scales: (await scalesFor(ctx, courseId)).map(({ id, name }) => ({ id, name })),
    categories: categoryOptions(await tree(ctx, courseId)),
    maxMb: await limitMb(ctx, course),
    /** There is work or a grade, so some settings cannot change any more. */
    isUsed: task ? await isUsed(ctx, task.activity) : false,
  }
}
