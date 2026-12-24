import type { FormInput } from '../../../shared/workshop.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { formInUse } from './grading.ts'
import { changeWorkshop, type Place } from './workshop.ts'

/** Writes the assessment form anew. Hold the workshop for a change first, so nobody uses the old one in the meantime. */
export async function saveForm(ctx: Context, { workshop }: Place, given: FormInput): Promise<void> {
  const { activity_id: id, strategy } = workshop
  if (given.strategy !== strategy) fieldErrors({ rows: 'The grading strategy was changed in the meantime. Load this page again.' })
  if (await formInUse(ctx, id)) fieldErrors({ rows: 'Someone has used this form in the meantime, so it can no longer change.' })

  await inTransaction(ctx, async (ctx) => {
    const old = ctx.db.selectFrom('workshop_criteria').select('id').where('activity_id', '=', id)
    await ctx.db.deleteFrom('workshop_levels').where('workshop_criterion_id', 'in', old).execute()
    await ctx.db.deleteFrom('workshop_criteria').where('activity_id', '=', id).execute()

    const rows = given.strategy === 'rubric' ? given.rows : given.rows.map((row) => ({ ...row, levels: [] }))
    for (const [position, { levels, ...criterion }] of rows.entries()) {
      const { id: criterionId } = await ctx.db
        .insertInto('workshop_criteria')
        .values({ ...criterion, position, activity_id: id })
        .returning('id')
        .executeTakeFirstOrThrow()
      if (levels.length > 0) {
        await ctx.db
          .insertInto('workshop_levels')
          .values(levels.map((level) => ({ ...level, workshop_criterion_id: criterionId })))
          .execute()
      }
    }
    const grades = given.strategy === 'errors' ? JSON.stringify(Object.fromEntries(given.error_grades.map((grade, index) => [index + 1, grade]))) : null
    await changeWorkshop(ctx, id, { error_grades: grades })
  })
}
