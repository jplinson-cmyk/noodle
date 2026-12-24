import type { Selectable } from 'kysely'
import { defaults, type Settings, settingsSchema } from '../../../shared/workshop.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { FieldErrors, fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { addManualItem, deleteItem, type GradeItem, type ItemData, itemFor, updateItem } from '../../core/gradebook.ts'
import { time } from '../../core/time.ts'
import type { DB } from '../../db/types.ts'
import { activity as activityRights, isYes } from '../../rights/index.ts'
import { formInUse, referenceOf, send, show } from './grading.ts'
import { deleteAssessments, remove, submissionsOf } from './submissions.ts'
import { changeWorkshop, criteriaOf, type Place, placeOf, secondItem, type Workshop } from './workshop.ts'

type Dates = Pick<Workshop, 'submit_from' | 'assess_from' | 'assess_until'>

const workshopOf = async (ctx: Context, activity: Activity) =>
  (await ctx.db.selectFrom('workshops').selectAll().where('activity_id', '=', activity.id).forUpdate().executeTakeFirst()) as Workshop | undefined

export const workshopType = defineActivityType<Settings>({
  key: 'workshop',
  label: 'Workshop',
  description: 'Students hand in work and assess the work of others. They get a grade for both.',
  icon: 'users',
  category: 'assessment',
  graded: true,
  completionRules: ['none', 'manual', 'viewed', 'submitted', 'passed'],
  defaults,
  settings: settingsSchema,

  async load(ctx, activity) {
    const { workshop } = await placeOf(ctx, activity.id)
    const item = await itemFor(ctx, activity)
    const local = async (moment: Date | null) => (await time.forInput(ctx, moment)) || null
    return {
      strategy: workshop.strategy,
      submission_points: item.max_points,
      pass_points: item.pass_points,
      assessment_points: (await secondItem(ctx, { activity, workshop }))?.max_points ?? 0,
      submission_instructions: workshop.submission_instructions,
      text_mode: workshop.text_mode,
      files_mode: workshop.files_mode,
      max_files: workshop.max_files,
      late_submissions: workshop.late_submissions,
      assessment_instructions: workshop.assessment_instructions,
      self_assessment: workshop.self_assessment,
      feedback_mode: workshop.feedback_mode,
      conclusion: workshop.conclusion,
      examples_mode: workshop.examples_mode,
      auto_switch: workshop.auto_switch,
      submit_from: await local(workshop.submit_from),
      assess_from: await local(workshop.assess_from),
      assess_until: await local(workshop.assess_until),
    }
  },

  async save(ctx, activity, settings) {
    const before = await workshopOf(ctx, activity)
    const { submission_points: _, pass_points: __, ...plain } = settings
    const dates: Dates = {
      submit_from: await time.toUtc(ctx, settings.submit_from, 'settings.submit_from'),
      assess_from: await time.toUtc(ctx, settings.assess_from, 'settings.assess_from'),
      assess_until: await time.toUtc(ctx, settings.assess_until, 'settings.assess_until'),
    }
    const errors = dateErrors(activity, dates)
    if (before && before.strategy !== settings.strategy && (await formInUse(ctx, activity.id))) {
      errors['settings.strategy'] = 'The assessment form has already been used, so the grading strategy cannot change.'
    }
    if (settings.auto_switch && !activity.due_at) errors['settings.auto_switch'] = 'Set a due date first: the switch happens at the submission deadline.'
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    if (before) await changeWorkshop(ctx, activity.id, { ...plain, ...dates })
    else
      await ctx.db
        .insertInto('workshops')
        .values({ ...plain, ...dates, activity_id: activity.id })
        .execute()
    await saveItems(ctx, await placeOf(ctx, activity.id), settings, before === undefined)

    // The maximum may have changed.
    const place = await placeOf(ctx, activity.id)
    if (place.workshop.phase === 'closed') await send(ctx, place)
  },

  // No way to a page that says no: assistants do not write the form.
  staffLinks: async (activity, ctx) => [
    ...(isYes(await activityRights.update(ctx, activity)) ? [{ label: 'Assessment form', url: `/activities/${activity.id}/workshop/form` }] : []),
    { label: 'Submissions allocation', url: `/activities/${activity.id}/workshop/allocations` },
  ],

  submitters: async (ctx, activity) => (await submissionsOf(ctx, activity.id).where('example_number', '=', 0).execute()).map((work) => work.user_id),

  /** The assessment form and the examples with their reference assessment go along; the copy starts in the setup phase. */
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await workshopType.save(ctx, to, await workshopType.load(ctx, from))
    const { workshop } = await placeOf(ctx, from.id)
    await changeWorkshop(ctx, to.id, { error_grades: workshop.error_grades && JSON.stringify(workshop.error_grades), strictness: workshop.strictness })

    const criteria = new Map<number, number>()
    const levels = new Map<number, number>()
    for (const { levels: own, ...criterion } of await criteriaOf(ctx, from.id)) {
      const copy = await ctx.db
        .insertInto('workshop_criteria')
        .values({ ...without(criterion), activity_id: to.id })
        .returning('id')
        .executeTakeFirstOrThrow()
      criteria.set(criterion.id, copy.id)
      for (const { definition, points, id } of own) {
        const level = await ctx.db.insertInto('workshop_levels').values({ workshop_criterion_id: copy.id, definition, points }).returning('id').executeTakeFirstOrThrow()
        levels.set(id, level.id)
      }
    }

    for (const example of await submissionsOf(ctx, from.id).where('example_number', '>', 0).orderBy('id').execute()) {
      const copy = await ctx.db
        .insertInto('workshop_submissions')
        .values({ ...without(example), activity_id: to.id })
        .returning('id')
        .executeTakeFirstOrThrow()
      for (const file of await files.of(ctx, 'workshop_submission', example.id)) await files.copy(ctx, file, ['workshop_submission', copy.id])
      const reference = await referenceOf(ctx, example.id)
      if (!reference) continue
      const assessment = await ctx.db
        .insertInto('workshop_assessments')
        .values({ ...without(reference), workshop_submission_id: copy.id })
        .returning('id')
        .executeTakeFirstOrThrow()
      const scores = await ctx.db.selectFrom('workshop_scores').selectAll().where('workshop_assessment_id', '=', reference.id).execute()
      const rows = scores.map(({ points, comment, workshop_criterion_id, workshop_level_id }) => ({
        points,
        comment,
        workshop_assessment_id: assessment.id,
        workshop_criterion_id: criteria.get(workshop_criterion_id) as number,
        workshop_level_id: levels.get(workshop_level_id ?? 0) ?? null,
      }))
      if (rows.length > 0) await ctx.db.insertInto('workshop_scores').values(rows).execute()
    }
  },

  /** Back to the setup phase. The form and the examples are staff's own, so they stay. */
  async reset(ctx, activity) {
    await inTransaction(ctx, async (ctx) => {
      const place = await placeOf(ctx, activity.id, 'change')
      await remove(ctx, activity, await submissionsOf(ctx, activity.id).where('example_number', '=', 0).execute())
      const tries = await ctx.db
        .selectFrom('workshop_assessments')
        .innerJoin('workshop_submissions', 'workshop_submissions.id', 'workshop_assessments.workshop_submission_id')
        .select('workshop_assessments.id')
        .where('workshop_submissions.activity_id', '=', activity.id)
        .where('workshop_assessments.weight', '=', 0)
        .execute()
      await deleteAssessments(
        ctx,
        tries.map((one) => one.id),
      )
      await show(ctx, place, false)
      await changeWorkshop(ctx, activity.id, { phase: 'setup', scheduled_allocation: null })
    })
  },

  /** The second grade item belongs to no activity, so it is told what happens to this one. */
  async follow(ctx, activity, what) {
    const workshop = await workshopOf(ctx, activity)
    const item = workshop && (await anySecondItem(ctx, workshop))
    if (!item) return
    if (what === 'restored') {
      // With no grade for assessing it was gone before.
      if (item.deleted_at !== null && workshop.assessment_points > 0) await bringBack(ctx, item)
    } else if (item.deleted_at === null) {
      if (what === 'renamed') await updateItem(ctx, item, { title: itemTitle(activity) })
      else await deleteItem(ctx, item)
    }
  },
})

/** A row without what the copy gets of its own. */
function without<Row extends { id: unknown; created_at: unknown; updated_at: unknown }>({ id, created_at, updated_at, ...rest }: Row) {
  return rest
}

function dateErrors({ due_at: due, closes_at: closes }: Activity, { submit_from: submit, assess_from: from, assess_until: until }: Dates): Record<string, string> {
  const errors: Record<string, string> = {}
  if (due && submit && submit >= due) errors['settings.submit_from'] = 'Handing in must start before the submission deadline.'
  if (due && from && from < due) errors['settings.assess_from'] = 'Assessing cannot start before the submission deadline.'
  if (until && from && until <= from) errors['settings.assess_until'] = 'The deadline must be after the start.'
  else if (until && due && until <= due) errors['settings.assess_until'] = 'The deadline for assessing must be after the submission deadline.'
  else if (until && closes && until > closes) errors['settings.assess_until'] = 'The deadline for assessing cannot be after the closing date.'
  return errors
}

const itemTitle = ({ title }: Activity): string => [...`${title} (assessment)`].slice(0, 200).join('')

/** Taken out or not. */
const anySecondItem = async (ctx: Context, { assessment_item_id: id }: Workshop): Promise<Selectable<DB['grade_items']> | undefined> =>
  id === null ? undefined : ctx.db.selectFrom('grade_items').selectAll().where('id', '=', id).executeTakeFirst()

/** shortcut: only the gradebook should write its tables; use its own function as soon as it can bring an item back. */
const bringBack = (ctx: Context, item: Pick<GradeItem, 'id'>) =>
  ctx.db.updateTable('grade_items').set({ deleted_at: null, updated_at: new Date() }).where('id', '=', item.id).execute()

/** Both items stay hidden until the workshop closes. */
async function saveItems(ctx: Context, { activity, workshop }: Place, settings: Settings, isNew: boolean): Promise<void> {
  const main = { max_points: settings.submission_points, pass_points: settings.pass_points, ...(isNew ? { is_visible: false } : {}) }
  await changeItem(ctx, await itemFor(ctx, activity), 'submission_points', main)

  const second = await anySecondItem(ctx, workshop)
  const values = { title: itemTitle(activity), max_points: settings.assessment_points }
  if (settings.assessment_points > 0) {
    if (second?.deleted_at) await bringBack(ctx, second)
    if (second) return changeItem(ctx, second, 'assessment_points', values)
    const { id } = await addManualItem(ctx, activity.course_id, { ...values, is_visible: workshop.phase === 'closed' })
    return void (await changeWorkshop(ctx, activity.id, { assessment_item_id: id }))
  }

  if (!second) return
  const given = await ctx.db.selectFrom('grades').select('id').where('grade_item_id', '=', second.id).where('points', 'is not', null).limit(1).executeTakeFirst()
  if (given) fieldErrors({ 'settings.assessment_points': 'Grades for assessing have already been given, so this cannot be 0.' })
  if (second.deleted_at === null) await deleteItem(ctx, second)
}

/** The gradebook knows its own fields, the form has others. */
async function changeItem(ctx: Context, item: Pick<GradeItem, 'id'>, field: 'submission_points' | 'assessment_points', values: ItemData): Promise<void> {
  try {
    await updateItem(ctx, item, values)
  } catch (error) {
    const { cause } = error as Error
    if (!(cause instanceof FieldErrors)) throw error
    fieldErrors(Object.fromEntries(Object.entries(cause.fields).map(([key, text]) => [`settings.${key === 'max_points' ? field : key}`, text])))
  }
}
