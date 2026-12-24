import { filesText, type Work } from '../../../shared/workshop.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import type { Place, Submission } from './workshop.ts'

/** The work people hand in, and the examples staff make. Callers ask for the right first. */

export const submissionsOf = (ctx: Context, activityId: number) => ctx.db.selectFrom('workshop_submissions').selectAll().where('activity_id', '=', activityId)

export const ownOf = (ctx: PersonContext, activityId: number): Promise<Submission | undefined> =>
  submissionsOf(ctx, activityId).where('example_number', '=', 0).where('user_id', '=', ctx.user.id).executeTakeFirst()

/** Saves own work, or an example: submission is what was there before. */
export async function save(ctx: PersonContext, { activity, course, workshop }: Place, before: Submission | null, given: Work, example: boolean): Promise<Submission> {
  return inTransaction(ctx, async (ctx) => {
    // Two windows with the same work must not add more files together than one may hand in.
    if (before) await ctx.db.selectFrom('workshop_submissions').select('id').where('id', '=', before.id).forUpdate().execute()
    const old = before ? await files.of(ctx, 'workshop_submission', before.id, 'work') : []
    const removed = old.filter((file) => given.removed.includes(file.id))
    const kept = old.length - removed.length

    const most = workshop.files_mode === 'off' ? 0 : Math.max(0, workshop.max_files - kept)
    if (given.uploads.length > most) fieldErrors({ uploads: workshop.files_mode === 'off' ? 'This workshop does not take files.' : filesText(workshop.max_files) })
    const body = workshop.text_mode !== 'off' && given.body?.trim() ? given.body : null
    const hasFiles = kept + given.uploads.length > 0
    // Examples may be anything staff like; people's own work follows the settings.
    if (!example && workshop.text_mode === 'required' && body === null) fieldErrors({ body: 'Write your text.' })
    if (!example && workshop.files_mode === 'required' && !hasFiles) fieldErrors({ uploads: 'Add a file.' })
    if (body === null && !hasFiles) fieldErrors({ [workshop.text_mode === 'off' ? 'uploads' : 'body']: 'Write something or add a file.' })

    const values = { title: given.title, body, updated_at: new Date(), ...(example && before ? {} : { submitted_at: new Date() }) }
    const saved = before
      ? await ctx.db.updateTable('workshop_submissions').set(values).where('id', '=', before.id).returningAll().executeTakeFirst()
      : await ctx.db
          .insertInto('workshop_submissions')
          .values({ ...values, submitted_at: new Date(), activity_id: activity.id, user_id: ctx.user.id, example_number: example ? await nextExample(ctx, activity.id) : 0 })
          .onConflict((row) => row.columns(['activity_id', 'user_id', 'example_number']).doNothing())
          .returningAll()
          .executeTakeFirst()
    // Pressed twice, or changed in another window.
    if (!saved) return conflict('This was saved or deleted in another window. Load this page again.')

    await files.remove(ctx, ...removed)
    for (const upload of given.uploads) await files.store(ctx, { to: ['workshop_submission', saved.id], collection: 'work', upload, course })
    if (!example) {
      await audit(ctx, 'submission.submitted', { subject: ['workshop_submission', saved.id], courseId: course.id, data: { title: saved.title } })
      await completion.record(ctx, activity, ctx.user.id, 'submitted')
    }
    return saved
  })
}

async function nextExample(ctx: Context, activityId: number): Promise<number> {
  const row = await ctx.db
    .selectFrom('workshop_submissions')
    .select((eb) => eb.fn.max('example_number').as('last'))
    .where('activity_id', '=', activityId)
    .executeTakeFirst()
  return (row?.last ?? 0) + 1
}

/** With their files, and everything people said about them. */
export async function remove(ctx: Context, activity: Activity, gone: Pick<Submission, 'id' | 'user_id' | 'example_number'>[]): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const ids = gone.map((one) => one.id)
    const assessments = await ctx.db.selectFrom('workshop_assessments').select('id').where('workshop_submission_id', '=', oneOf(ids)).execute()
    await deleteAssessments(
      ctx,
      assessments.map((one) => one.id),
    )
    await files.remove(ctx, ...(await files.of(ctx, 'workshop_submission', ids)))
    await ctx.db.deleteFrom('workshop_submissions').where('id', '=', oneOf(ids)).execute()

    const authors = gone.filter((one) => one.example_number === 0).map((one) => one.user_id)
    if (activity.completion_rule === 'submitted' && authors.length > 0) await completion.forget(ctx, activity, authors)
  })
}

export async function deleteAssessments(ctx: Context, ids: number[]): Promise<void> {
  await ctx.db.deleteFrom('workshop_scores').where('workshop_assessment_id', '=', oneOf(ids)).execute()
  await ctx.db.deleteFrom('workshop_assessments').where('id', '=', oneOf(ids)).execute()
}
