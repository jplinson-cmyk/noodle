import { type Selectable, sql } from 'kysely'
import { FORM_OPTIONS, type FormMethod, type GradingForm, type GuideData, type PickedRow, type Picks, type RubricData, workOut } from '../../shared/advanced-grading.ts'
import type { DB } from '../db/types.ts'
import type { Activity } from './activities.ts'
import { type Context, inTransaction } from './context.ts'
import { fieldErrors, missing } from './errors.ts'
import { oneOf } from './standing.ts'

/** Rubrics and marking guides: the form in use, the mark it works out, and what was picked. Callers ask for the right first. */

export type GradingResult = Selectable<DB['grading_results']>

/** The rubric or guide markers use now. Null means a plain mark, also while the form is still a draft. */
export async function activeForm(ctx: Context, activity: Pick<Activity, 'id'>): Promise<GradingForm | null> {
  const own = await ctx.db.selectFrom('assignments').select('grading_method').where('activity_id', '=', activity.id).executeTakeFirst()
  if (!own || own.grading_method === 'simple') return null
  const form = await findForm(ctx, activity.id, own.grading_method as FormMethod)
  return form?.status === 'ready' ? form : null
}

/** The form of one method, ready or not. For the page that writes it. */
export async function findForm(ctx: Context, activityId: number, method: FormMethod): Promise<GradingForm | null> {
  return (await formsOf(ctx, activityId)).find((form) => form.method === method) ?? null
}

async function formsOf(ctx: Context, activityId: number): Promise<GradingForm[]> {
  const forms = await ctx.db.selectFrom('grading_forms').selectAll().where('activity_id', '=', activityId).orderBy('id').execute()
  const formIds = oneOf(forms.map((form) => form.id))
  const criteria = await ctx.db.selectFrom('grading_criteria').selectAll().where('grading_form_id', '=', formIds).orderBy('position').orderBy('id').execute()
  const comments = await ctx.db.selectFrom('grading_comments').selectAll().where('grading_form_id', '=', formIds).orderBy('position').orderBy('id').execute()
  const criterionIds = oneOf(criteria.map((criterion) => criterion.id))
  const levels = await ctx.db.selectFrom('grading_levels').selectAll().where('grading_criterion_id', '=', criterionIds).orderBy('points').orderBy('id').execute()

  return forms.map(({ id, activity_id, method, status, name, description, options }) => ({
    id,
    activity_id,
    method: method as FormMethod,
    status: status as GradingForm['status'],
    name,
    description,
    options: { ...FORM_OPTIONS, ...(options as Partial<GradingForm['options']> | null) },
    criteria: criteria
      .filter((criterion) => criterion.grading_form_id === id)
      .map(({ id, title, student_text, marker_text, max_points }) => ({
        id,
        title,
        student_text,
        marker_text,
        max_points,
        levels: levels.filter((level) => level.grading_criterion_id === id).map(({ id, points, body }) => ({ id, points, body })),
      })),
    comments: comments.filter((comment) => comment.grading_form_id === id).map((comment) => comment.body),
  }))
}

/** The mark for what the marker picked, and the rows for storePicks(). What is missing stands at picks.{criterion id}. */
export function markFrom(form: GradingForm, picks: Picks, max: number, field = 'picks'): { points: number; rows: PickedRow[] } {
  const { points, rows, errors } = workOut(form, picks, max)
  if (errors) return fieldErrors(Object.fromEntries(Object.entries(errors).map(([id, message]) => [`${field}.${id}`, message])))
  return { points, rows }
}

export async function storePicks(ctx: Context, submissionId: number, rows: PickedRow[]): Promise<void> {
  if (rows.length === 0) return
  const now = new Date()
  await ctx.db
    .insertInto('grading_results')
    .values(rows.map((row) => ({ ...row, submission_id: submissionId, created_at: now, updated_at: now })))
    .onConflict((conflict) =>
      conflict.columns(['submission_id', 'grading_criterion_id']).doUpdateSet((eb) => ({
        grading_level_id: eb.ref('excluded.grading_level_id'),
        points: eb.ref('excluded.points'),
        comment: eb.ref('excluded.comment'),
        updated_at: now,
      })),
    )
    .execute()
}

/** What was picked for one piece of work, by criterion id. Never show it to a student before the mark is released. */
export async function results(ctx: Context, form: GradingForm, submissionId: number | null): Promise<Record<number, GradingResult>> {
  if (submissionId === null) return {}
  const rows = await ctx.db
    .selectFrom('grading_results')
    .selectAll()
    .where('submission_id', '=', submissionId)
    .where('grading_criterion_id', '=', oneOf(form.criteria.map((criterion) => criterion.id)))
    .execute()
  return Object.fromEntries(rows.map((row) => [row.grading_criterion_id, row]))
}

/** Work has been marked with it. */
export const isUsed = (ctx: Context, form: GradingForm): Promise<boolean> =>
  used(
    ctx,
    'grading_criterion_id',
    form.criteria.map((criterion) => criterion.id),
  )

async function used(ctx: Context, column: 'grading_criterion_id' | 'grading_level_id', ids: number[]): Promise<boolean> {
  return (await ctx.db.selectFrom('grading_results').select('id').where(column, '=', oneOf(ids)).limit(1).executeTakeFirst()) !== undefined
}

/**
 * Rows with an id change, rows without one are new, and rows left out go. Nothing a mark points at can go.
 *
 * @param data checked with rubricSchema or guideSchema
 */
export async function saveForm(ctx: Context, activityId: number, method: FormMethod, data: RubricData | GuideData): Promise<GradingForm> {
  return inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const values = { name: data.name, description: data.description || null, status: data.status, options: JSON.stringify(data.options), updated_at: now }
    const { id: formId } = await ctx.db
      .insertInto('grading_forms')
      .values({ ...values, activity_id: activityId, method, created_at: now })
      .onConflict((conflict) => conflict.columns(['activity_id', 'method']).doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow()

    // The row above is locked now, so two people who save at once do it one after the other.
    const old = (await findForm(ctx, activityId, method))?.criteria ?? []
    const kept = data.criteria.flatMap((row) => row.id ?? [])
    await remove(
      ctx,
      'grading_criteria',
      old.map((criterion) => criterion.id).filter((id) => !kept.includes(id)),
    )

    for (const [position, row] of data.criteria.entries()) {
      const { title } = row
      const criterion = {
        position,
        title,
        student_text: row.student_text || null,
        marker_text: row.marker_text || null,
        max_points: 'max_points' in row ? row.max_points : null,
        updated_at: now,
      }
      const known = old.find((one) => one.id === row.id)
      // Found through the form, so an id from another assignment is a 404.
      if (row.id && !known) missing()
      const { id: criterionId } = known
        ? await ctx.db.updateTable('grading_criteria').set(criterion).where('id', '=', known.id).returning('id').executeTakeFirstOrThrow()
        : await ctx.db
            .insertInto('grading_criteria')
            .values({ ...criterion, grading_form_id: formId, created_at: now })
            .returning('id')
            .executeTakeFirstOrThrow()
      if (!('levels' in row)) continue

      const levels = known?.levels.map((level) => level.id) ?? []
      await remove(
        ctx,
        'grading_levels',
        levels.filter((id) => !row.levels.some((level) => level.id === id)),
      )
      for (const { id, points, body } of row.levels) {
        if (id && !levels.includes(id)) missing()
        if (id) await ctx.db.updateTable('grading_levels').set({ points, body }).where('id', '=', id).execute()
        else await ctx.db.insertInto('grading_levels').values({ grading_criterion_id: criterionId, points, body }).execute()
      }
    }

    const comments = data.comments.map((body) => body.trim()).filter((body) => body !== '')
    await ctx.db.deleteFrom('grading_comments').where('grading_form_id', '=', formId).execute()
    if (comments.length > 0) {
      await ctx.db
        .insertInto('grading_comments')
        .values(comments.map((body, position) => ({ grading_form_id: formId, position, body })))
        .execute()
    }

    return (await findForm(ctx, activityId, method)) as GradingForm
  })
}

async function remove(ctx: Context, table: 'grading_criteria' | 'grading_levels', ids: number[]): Promise<void> {
  if (ids.length === 0) return
  if (await used(ctx, table === 'grading_criteria' ? 'grading_criterion_id' : 'grading_level_id', ids)) {
    fieldErrors({ criteria: 'A criterion or level that was used for marking cannot be deleted. You can still change its text.' })
  }
  if (table === 'grading_criteria') await ctx.db.deleteFrom('grading_levels').where('grading_criterion_id', '=', oneOf(ids)).execute()
  await sql`delete from ${sql.table(table)} where id = ${oneOf(ids)}`.execute(ctx.db)
}

/** Both forms of an assignment, into its copy. */
export async function copyForms(ctx: Context, fromId: number, toId: number): Promise<void> {
  for (const form of await formsOf(ctx, fromId)) {
    const criteria = form.criteria.map(({ id: _, levels, max_points, ...rest }) =>
      form.method === 'rubric' ? { ...rest, levels: levels.map(({ points, body }) => ({ points, body })) } : { ...rest, max_points: max_points ?? 0 },
    )
    await saveForm(ctx, toId, form.method, { ...form, criteria } as RubricData | GuideData)
  }
}
