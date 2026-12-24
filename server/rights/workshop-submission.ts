import type { Context } from '../core/context.ts'
import { reaches } from '../core/groups.ts'
import { learnsWithin, marksIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { type ActivityRow, findActivity, finder, isFuture, isPast, listFinder, me, type Row } from './facts.ts'

type SubmissionRow = Row<'workshop_submissions', 'id' | 'activity_id' | 'user_id' | 'example_number' | 'is_published'>

const findWorkshop = finder('workshop', (ctx, ids) =>
  ctx.db
    .selectFrom('workshops')
    .innerJoin('activities', 'activities.id', 'workshops.activity_id')
    .select([
      'workshops.activity_id as id',
      'workshops.phase',
      'workshops.submit_from',
      'workshops.late_submissions',
      'workshops.examples_mode',
      'workshops.assess_from',
      'workshops.assess_until',
      'activities.due_at',
    ])
    .where('workshops.activity_id', 'in', ids)
    .execute(),
)
type WorkshopRow = Omit<NonNullable<Awaited<ReturnType<typeof findWorkshop>>>, 'id'>

const assessmentsOf = listFinder('workshop assessments', (ctx, ids) =>
  ctx.db.selectFrom('workshop_assessments').select(['workshop_submission_id as of', 'user_id', 'weight', 'assessed_at']).where('workshop_submission_id', 'in', ids).execute(),
)

export const isExample = (submission: Pick<SubmissionRow, 'example_number'>): boolean => submission.example_number > 0

/** due_at is the one of the activity. */
type Handing = Pick<WorkshopRow, 'phase' | 'submit_from' | 'late_submissions' | 'due_at'>

/** May someone who has sent nothing yet still do so? */
export function takesNew(workshop: Handing): boolean {
  if (isFuture(workshop.submit_from)) return false
  return workshop.phase === 'submission' ? !isPast(workshop.due_at) || workshop.late_submissions : workshop.phase === 'assessment' && workshop.late_submissions
}

export const takesChanges = (workshop: Handing): boolean => workshop.phase === 'submission' && !isFuture(workshop.submit_from) && !isPast(workshop.due_at)

/** Examples the reader still has to try. Only those with a reference assessment count. */
export async function untriedExamples(ctx: Context, activityId: number): Promise<number> {
  if ((await findWorkshop(ctx, activityId))?.examples_mode === 'off') return 0
  const { count } = await ctx.db
    .selectFrom('workshop_submissions as example')
    .select((e) => e.fn.countAll<number>().as('count'))
    .where('example.activity_id', '=', activityId)
    .where('example.example_number', '>', 0)
    .where((e) => {
      const assessed = e.selectFrom('workshop_assessments').select('workshop_assessments.id').whereRef('workshop_submission_id', '=', 'example.id')
      return e.and([e.exists(assessed.where('weight', '>', 0)), e.not(e.exists(assessed.where('workshop_assessments.user_id', '=', me(ctx)).where('assessed_at', 'is not', null)))])
    })
    .executeTakeFirstOrThrow()
  return count
}

/** Someone who assesses this work, once assessing has begun. */
const isAllocated = async (ctx: Context, submission: SubmissionRow, workshop: WorkshopRow): Promise<boolean> =>
  workshop.phase !== 'setup' && workshop.phase !== 'submission' && (await assessmentsOf(ctx, submission.id)).some((assessment) => assessment.user_id === me(ctx))

export async function view(ctx: Context, submission: SubmissionRow): Promise<Answer> {
  const seen = await within.view(ctx, submission.activity_id)
  if (seen !== 'yes') return seen
  const [activity, workshop] = await Promise.all([findActivity(ctx, submission.activity_id), findWorkshop(ctx, submission.activity_id)])
  if (!activity || !workshop) return 'missing'

  if (await marksIn(ctx, activity.id)) return knownIf(isExample(submission) || (await reaches(ctx, activity, submission.user_id)))
  if (!(await learnsWithin(ctx, activity.id))) return 'missing'
  if (isExample(submission)) return knownIf(workshop.examples_mode !== 'off' && workshop.phase !== 'setup')
  return knownIf(
    submission.user_id === me(ctx) ||
      (await isAllocated(ctx, submission, workshop)) ||
      (workshop.phase === 'closed' && submission.is_published && (await reaches(ctx, activity, submission.user_id))),
  )
}

/** Send one's own work for the first time. */
export async function create(ctx: Context, activity: Pick<ActivityRow, 'id'>): Promise<Answer> {
  const workshop = await findWorkshop(ctx, activity.id)
  if (!workshop) return 'missing'
  const allowed = await within.participate(ctx, activity.id)
  if (allowed !== 'yes') return allowed
  if (workshop.phase === 'submission' && isFuture(workshop.submit_from)) return { no: 'Handing in has not started yet.' }
  if (!takesNew(workshop)) return { no: 'Work cannot be handed in now.' }
  const own = await ctx.db
    .selectFrom('workshop_submissions')
    .select('id')
    .where('activity_id', '=', activity.id)
    .where('example_number', '=', 0)
    .where('user_id', '=', me(ctx))
    .executeTakeFirst()
  if (own) return { no: 'You have already handed in your work.' }
  if (workshop.examples_mode === 'before_submission' && (await untriedExamples(ctx, activity.id)) > 0) return { no: 'Assess the example work first.' }
  return 'yes'
}

export async function update(ctx: Context, submission: SubmissionRow): Promise<Answer> {
  if (isExample(submission)) return within.update(ctx, submission.activity_id)
  const workshop = await findWorkshop(ctx, submission.activity_id)
  return submission.user_id === me(ctx) && workshop && takesChanges(workshop) ? within.participate(ctx, submission.activity_id) : within.refusal(ctx, submission.activity_id)
}

/** Own work can be taken back until someone has assessed it. */
const remove = async (ctx: Context, submission: SubmissionRow): Promise<Answer> =>
  isExample(submission) || (await assessmentsOf(ctx, submission.id)).every((assessment) => assessment.assessed_at === null)
    ? update(ctx, submission)
    : within.refusal(ctx, submission.activity_id)

export { remove as delete }

/** Fill in, or change, one's own assessment of this submission. */
export async function assess(ctx: Context, submission: SubmissionRow): Promise<Answer> {
  const seen = await view(ctx, submission)
  const workshop = await findWorkshop(ctx, submission.activity_id)
  if (seen !== 'yes' || !workshop) return seen
  const { phase } = workshop

  if (await marksIn(ctx, submission.activity_id)) {
    if (isExample(submission)) return phase === 'closed' ? 'no' : within.update(ctx, submission.activity_id)
    if (submission.user_id === me(ctx)) return { no: 'You cannot mark your own work.' }
    return phase === 'assessment' || phase === 'evaluation' ? 'yes' : { no: 'Work cannot be assessed in this phase.' }
  }

  const allowed = await within.participate(ctx, submission.activity_id)
  if (allowed !== 'yes') return allowed
  if (isExample(submission)) {
    const hasReference = (await assessmentsOf(ctx, submission.id)).some((assessment) => assessment.weight > 0)
    return (phase === 'submission' || phase === 'assessment') && hasReference ? 'yes' : { no: 'This example cannot be assessed now.' }
  }
  if (phase !== 'assessment') return { no: 'Work cannot be assessed in this phase.' }
  if (!(await isAllocated(ctx, submission, workshop))) return 'missing'
  if (isFuture(workshop.assess_from)) return { no: 'Assessing has not started yet.' }
  if (isPast(workshop.assess_until)) return { no: 'The deadline for assessing has passed.' }
  if (workshop.examples_mode === 'before_assessment' && (await untriedExamples(ctx, submission.activity_id)) > 0) {
    return { no: 'Assess the example work first.' }
  }
  return 'yes'
}

/** Change either grade by hand, write to the people involved and publish the work. */
export async function evaluate(ctx: Context, submission: SubmissionRow): Promise<Answer> {
  const seen = await view(ctx, submission)
  if (seen !== 'yes') return seen
  const workshop = await findWorkshop(ctx, submission.activity_id)
  const allowed = !isExample(submission) && submission.user_id !== me(ctx) && workshop?.phase === 'evaluation' && (await marksIn(ctx, submission.activity_id))
  return allowed ? 'yes' : 'no'
}
