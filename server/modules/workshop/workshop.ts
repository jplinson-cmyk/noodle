import type { Selectable } from 'kysely'
import type { AllocationOptions, AllocationResult, examplesModes, modes, Phase, Strategy } from '../../../shared/workshop.ts'
import { type Activity, type Course, findActivity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { type Item, items } from '../../core/gradebook.ts'
import { isCurrent } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'

type Mode = (typeof modes)[number]
/** Random allocation once the submission deadline has passed. */
export type Plan = AllocationOptions & { enabled: true; done_at?: string; result?: AllocationResult }
type Typed = {
  phase: Phase
  strategy: Strategy
  text_mode: Mode
  files_mode: Mode
  feedback_mode: Mode
  examples_mode: (typeof examplesModes)[number]
  /** Number of mistakes => grade in percent. */
  error_grades: Record<string, number> | null
  scheduled_allocation: Plan | null
}
export type Workshop = Omit<Selectable<DB['workshops']>, keyof Typed> & Typed
export type Submission = Selectable<DB['workshop_submissions']>
export type Assessment = Selectable<DB['workshop_assessments']>
export type Score = Selectable<DB['workshop_scores']>
export type Level = Selectable<DB['workshop_levels']>
export type Criterion = Selectable<DB['workshop_criteria']> & { levels: Level[] }
export type Place = { activity: Activity; course: Course; workshop: Workshop }

/**
 * A workshop with its activity and course, or a 404. Changes hold it until they are saved: `use` lets others do the same thing
 * at the same time, such as handing in, and `change` is for what touches everybody, such as another phase.
 */
export async function placeOf(ctx: Context, activityId: number, hold?: 'use' | 'change'): Promise<Place> {
  const row = ctx.db.selectFrom('workshops').selectAll().where('activity_id', '=', activityId)
  const workshop = found(await (hold === 'change' ? row.forUpdate() : hold === 'use' ? row.forShare() : row).executeTakeFirst()) as Workshop
  const activity = await findActivity(ctx, activityId)
  const course = await ctx.db.selectFrom('courses').selectAll().where('id', '=', activity.course_id).where('deleted_at', 'is', null).executeTakeFirst()
  return { workshop, activity, course: found(course) }
}

export const changeWorkshop = (
  ctx: Context,
  activityId: number,
  values: Partial<Omit<Selectable<DB['workshops']>, 'error_grades' | 'scheduled_allocation'>> & { error_grades?: string | null; scheduled_allocation?: string | null },
) =>
  ctx.db
    .updateTable('workshops')
    .set({ ...values, updated_at: new Date() })
    .where('activity_id', '=', activityId)
    .execute()

/** The assessment form, in order. The lowest level comes first. */
export async function criteriaOf(ctx: Context, activityId: number): Promise<Criterion[]> {
  const criteria = await ctx.db.selectFrom('workshop_criteria').selectAll().where('activity_id', '=', activityId).orderBy('position').orderBy('id').execute()
  const levels = await ctx.db
    .selectFrom('workshop_levels')
    .selectAll()
    .where('workshop_criterion_id', 'in', (eb) => eb.selectFrom('workshop_criteria').select('id').where('activity_id', '=', activityId))
    .orderBy('points')
    .orderBy('id')
    .execute()
  const byCriterion = Map.groupBy(levels, (level) => level.workshop_criterion_id)
  return criteria.map((criterion) => ({ ...criterion, levels: byCriterion.get(criterion.id) ?? [] }))
}

/** Assessments of people's work, not of examples. */
export const assessmentsIn = (ctx: Context, activityId: number) =>
  ctx.db
    .selectFrom('workshop_assessments')
    .innerJoin('workshop_submissions', 'workshop_submissions.id', 'workshop_assessments.workshop_submission_id')
    .where('workshop_submissions.activity_id', '=', activityId)
    .where('workshop_submissions.example_number', '=', 0)

/** Everybody who learns in the course now, whoever asks. For lists of people add groups.limit(). */
export const studentsOf = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('users')
    .where('users.id', 'in', (eb) => eb.selectFrom('enrolments').select('user_id').where('course_id', '=', courseId).where('role', '=', 'student').where(isCurrent()))

/** The column in the gradebook for assessing, unless there is none or somebody deleted it there. */
export async function secondItem(ctx: Context, { activity, workshop }: Pick<Place, 'activity' | 'workshop'>): Promise<Item | null> {
  if (workshop.assessment_item_id === null) return null
  return (await items(ctx, [activity.course_id])).find((item) => item.id === workshop.assessment_item_id) ?? null
}
