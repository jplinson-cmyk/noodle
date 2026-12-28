import { z } from 'zod'
import type { fieldVisibilities } from '../../../shared/accounts.ts'
import { canBeUnique, fieldForm, optionsIn } from '../../../shared/directory.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, site } from '../../rights/index.ts'
import { allFields, answerProblems, type Field } from '../accounts/custom-fields.ts'

/** The extra questions about each person, and the only writer of them. The answers belong to the module accounts. */

const id = z.number().int().min(1)
const fieldOf = async (ctx: Context, id: number): Promise<Field> => found((await allFields(ctx)).find((field) => field.id === id))

async function saveField(ctx: Context, fieldId: number | null, form: z.infer<typeof fieldForm>): Promise<void> {
  const before = fieldId === null ? null : await fieldOf(ctx, fieldId)
  // Answers were checked against the old type, so the type stays.
  const type = before?.type ?? form.type
  const options = type === 'menu' ? optionsIn(form.options) : []
  if (type === 'menu' && options.length === 0) fieldErrors({ options: 'Fill in this field.' })
  const unique_values = form.unique_values && canBeUnique(type)
  // One answer for everybody cannot also be different for everybody.
  const default_value = unique_values || form.default_value === '' ? null : form.default_value
  if (default_value !== null) {
    const asked = { ...form, type, options, unique_values: false } as unknown as Field
    const problem = Object.values(await answerProblems(ctx, [asked], { [form.shortname]: default_value }, { strict: false, userId: null }))[0]
    if (problem) fieldErrors({ default_value: problem })
  }

  const { name, shortname, visibility, required, locked, on_signup } = form
  const values = { name, shortname, type, visibility, required, locked, on_signup, unique_values, default_value, options: type === 'menu' ? JSON.stringify(options) : null }
  await inTransaction(ctx, async (ctx) => {
    const saved = await (before
      ? ctx.db
          .updateTable('profile_fields')
          .set({ ...values, updated_at: new Date() })
          .where('id', '=', before.id)
          .returning('id')
          .executeTakeFirst()
      : ctx.db
          .insertInto('profile_fields')
          .values((e) => ({ ...values, position: e.selectFrom('profile_fields').select((e) => e(e.fn.coalesce(e.fn.max('position'), e.lit(0)), '+', 1).as('next')) }))
          .returning('id')
          .executeTakeFirst()
    ).catch((error: { code?: string }) => (error.code === '23505' ? fieldErrors({ shortname: 'The short name has already been taken.' }) : Promise.reject(error)))
    await audit(ctx, before ? 'profile_field.updated' : 'profile_field.created', { subject: ['profile_field', found(saved).id], data: { name } })
  })
}

export const fieldsRouter = router({
  list: person.query(async ({ ctx }) => {
    allow(await site.manageSettings(ctx))
    const counts = await ctx.db
      .selectFrom('profile_values')
      .select((e) => ['profile_field_id as id', e.fn.countAll<number>().as('answers')])
      .groupBy('profile_field_id')
      .execute()
    const answers = new Map(counts.map((one) => [one.id, one.answers]))
    return (await allFields(ctx)).map((field) => ({
      id: field.id,
      name: field.name,
      shortname: field.shortname,
      type: field.type,
      visibility: field.visibility as keyof typeof fieldVisibilities,
      required: field.required,
      locked: field.locked,
      on_signup: field.on_signup,
      unique_values: field.unique_values,
      default_value: field.default_value ?? '',
      options: field.options.join('\n'),
      answers: answers.get(field.id) ?? 0,
    }))
  }),

  /** fieldId null: a new one. */
  save: person.input(z.object({ fieldId: id.nullable(), form: fieldForm })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    await saveField(ctx, input.fieldId, input.form)
  }),

  /** At either end nothing happens. */
  move: person.input(z.object({ fieldId: id, step: z.union([z.literal(-1), z.literal(1)]) })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const { id } = await fieldOf(ctx, input.fieldId)
    await inTransaction(ctx, async (ctx) => {
      const ids = (await ctx.db.selectFrom('profile_fields').select('id').orderBy('position').orderBy('id').forUpdate().execute()).map((field) => field.id)
      const from = ids.indexOf(id)
      const other = ids[from + input.step]
      if (from < 0 || other === undefined) return
      for (const [position, id] of ids
        .with(from, other)
        .with(from + input.step, input.fieldId)
        .entries()) {
        await ctx.db.updateTable('profile_fields').set({ position }).where('id', '=', id).execute()
      }
    })
  }),

  /** With everybody's answers. */
  remove: person.input(z.object({ fieldId: id })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const { id, name } = await fieldOf(ctx, input.fieldId)
    await inTransaction(ctx, async (ctx) => {
      const { numDeletedRows } = await ctx.db.deleteFrom('profile_values').where('profile_field_id', '=', id).executeTakeFirstOrThrow()
      await ctx.db.deleteFrom('profile_fields').where('id', '=', id).execute()
      await audit(ctx, 'profile_field.deleted', { subject: ['profile_field', id], data: { name, answers: Number(numDeletedRows) } })
    })
  }),
})
