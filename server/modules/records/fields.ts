import { type FieldValues, mostFields, type RecordField, renameIn, sortOptions } from '../../../shared/records.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { openToTeacher, type Place } from './database.ts'

export const tooMany = `A database can have at most ${mostFields} fields.`

const fieldOf = ({ fields }: Place, fieldId: number): RecordField => found(fields.find((field) => field.id === fieldId))

/** Behind the fields that are there. Answers with the new ids, in the same order. */
export async function addFields(ctx: Context, activityId: number, added: FieldValues[]): Promise<number[]> {
  if (added.length === 0) return []
  const { last } = await ctx.db
    .selectFrom('record_fields')
    .select((eb) => eb.fn.max<number | null>('position').as('last'))
    .where('activity_id', '=', activityId)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow()
  const now = new Date()
  const rows = await ctx.db
    .insertInto('record_fields')
    .values(
      added.map(({ type, name, description, is_required, choices }, index) => ({
        ...{ type, name, description, is_required },
        choices: choices && JSON.stringify(choices),
        activity_id: activityId,
        position: (last ?? 0) + index + 1,
        created_at: now,
        updated_at: now,
      })),
    )
    .returning(['id', 'position'])
    .execute()
  return rows.toSorted((a, b) => a.position - b.position).map((row) => row.id)
}

export const saveField = (ctx: Context, activityId: number, fieldId: number | null, values: FieldValues): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { set, fields } = await openToTeacher(ctx, activityId, true)
    const old = fieldId === null ? undefined : found(fields.find((field) => field.id === fieldId))
    if (fields.some((field) => field !== old && field.name.toLowerCase() === values.name.toLowerCase())) {
      fieldErrors({ 'field.name': 'Another field already has this name.' })
    }
    if (!old) {
      if (fields.length >= mostFields) fieldErrors({ 'field.name': tooMany })
      await addFields(ctx, activityId, [values])
      return
    }
    // The answers that are there would not fit.
    if (old.type !== values.type) refuse('The type of a field cannot be changed.')
    const now = new Date()
    if (old.name !== values.name) {
      const renamed = (template: string | null) => renameIn(template, old.name, values.name)
      await ctx.db
        .updateTable('record_sets')
        .set({ list_template: renamed(set.list_template), single_template: renamed(set.single_template), updated_at: now })
        .where('activity_id', '=', activityId)
        .execute()
    }
    await ctx.db
      .updateTable('record_fields')
      .set({ ...values, choices: values.choices && JSON.stringify(values.choices), updated_at: now })
      .where('id', '=', old.id)
      .execute()
  })

/** The answers stay in the database but are no longer shown anywhere. */
export const removeField = (ctx: Context, activityId: number, fieldId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { id } = fieldOf(await openToTeacher(ctx, activityId, true), fieldId)
    await ctx.db.updateTable('record_sets').set({ sort_by: 'added' }).where('activity_id', '=', activityId).where('sort_by', '=', String(id)).execute()
    await ctx.db.updateTable('record_fields').set({ deleted_at: new Date() }).where('id', '=', id).execute()
  })

/** One place up (-1) or down (1). */
export const moveField = (ctx: Context, activityId: number, fieldId: number, by: 1 | -1): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openToTeacher(ctx, activityId, true)
    const field = fieldOf(place, fieldId)
    const order = place.fields.filter((one) => one !== field)
    order.splice(Math.max(0, place.fields.indexOf(field) + by), 0, field)
    // All of them, because a restored course may have two on one place. There are at most 50.
    for (const [index, { id }] of order.entries()) {
      await ctx.db
        .updateTable('record_fields')
        .set({ position: index + 1 })
        .where('id', '=', id)
        .execute()
    }
  })

export async function saveSorting(ctx: Context, activityId: number, values: { sort_by: string; sort_descending: boolean }): Promise<void> {
  const { fields } = await openToTeacher(ctx, activityId)
  if (!sortOptions(fields).some((one) => one.value === values.sort_by)) fieldErrors({ sort_by: 'Choose one from the list.' })
  await ctx.db.updateTable('record_sets').set(values).where('activity_id', '=', activityId).execute()
}
