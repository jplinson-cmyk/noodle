import { sql } from 'kysely'
import { type Phase, phases, type Task } from '../../../shared/workshop.ts'
import type { PersonContext } from '../../core/context.ts'
import { time } from '../../core/time.ts'
import { isFuture, isPast } from '../../rights/facts.ts'
import { activity as activityRights, isYes, workshopSubmission } from '../../rights/index.ts'
import { formReady } from './grading.ts'
import { ownOf } from './submissions.ts'
import { assessmentsIn, criteriaOf, type Place, studentsOf } from './workshop.ts'

/** What the phase planner lists under each phase. */
type Tasks = Record<Phase, Task[]>

const written = (text: string | null): Task['state'] => (text?.trim() ? 'done' : 'todo')

async function dates(ctx: PersonContext, all: Record<string, Date | null>): Promise<Task[]> {
  const lines: Task[] = []
  for (const [label, date] of Object.entries(all)) if (date) lines.push({ label: `${label}: ${await time.show(ctx, date)}`, state: 'info' })
  return lines
}
const datesOfSubmission = (ctx: PersonContext, { activity, workshop }: Place) =>
  dates(ctx, { 'Open for submissions from': workshop.submit_from, 'Submissions deadline': activity.due_at })
const datesOfAssessment = (ctx: PersonContext, { workshop }: Place) =>
  dates(ctx, { 'Open for assessment from': workshop.assess_from, 'Deadline for assessment': workshop.assess_until })

export async function forStaff(ctx: PersonContext, place: Place): Promise<Tasks> {
  const { activity, course, workshop } = place
  const { id } = activity
  const canEdit = isYes(await activityRights.update(ctx, activity))
  const edit = canEdit ? `/activities/${id}/edit` : null

  const { expected } = await studentsOf(ctx, course.id)
    .select((eb) => eb.fn.countAll<number>().as('expected'))
    .executeTakeFirstOrThrow()
  const work = await ctx.db
    .selectFrom('workshop_submissions as work')
    .select([
      sql<number>`count(*) filter (where example_number = 0)`.as('sent'),
      // Work that only its author assesses still needs somebody else.
      sql<number>`count(*) filter (where example_number = 0 and not exists (
        select from workshop_assessments one where one.workshop_submission_id = work.id and one.user_id <> work.user_id))`.as('unallocated'),
      sql<number>`count(*) filter (where example_number = 0 and coalesce(override_percent, percent) is not null)`.as('graded'),
      sql<number>`count(*) filter (where example_number > 0)`.as('examples'),
      sql<number>`count(*) filter (where example_number > 0 and exists (
        select from workshop_assessments one where one.workshop_submission_id = work.id and one.weight > 0))`.as('ready'),
    ])
    .where('activity_id', '=', id)
    .executeTakeFirstOrThrow()
  const { asked, made, judged } = await assessmentsIn(ctx, id)
    .select([
      sql<number>`count(*)`.as('asked'),
      sql<number>`count(assessed_at)`.as('made'),
      sql<number>`count(quality_percent) filter (where assessed_at is not null)`.as('judged'),
    ])
    .executeTakeFirstOrThrow()

  const criteria = await criteriaOf(ctx, id)
  const ready = formReady(workshop, criteria)
  const examples: Task = {
    label: 'Prepare example submissions',
    state: work.examples > 0 && work.ready === work.examples ? 'done' : 'todo',
    detail: `Ready: ${work.ready} of ${work.examples}`,
  }

  return {
    setup: [
      { label: 'Write the introduction', state: written(activity.intro), url: edit },
      { label: 'Write the instructions for submission', state: written(workshop.submission_instructions), url: edit },
      {
        label: 'Prepare the assessment form',
        state: ready ? 'done' : 'todo',
        url: canEdit ? `/activities/${id}/workshop/form` : null,
        detail: criteria.length > 0 && !ready ? 'The form does not fit the grading strategy. Complete it and save it again.' : null,
      },
      ...(workshop.examples_mode === 'off' ? [] : [examples]),
    ],
    submission: [
      { label: 'Write the instructions for assessment', state: written(workshop.assessment_instructions), url: edit },
      {
        label: 'Allocate submissions',
        state: work.sent > 0 && work.unallocated === 0 ? 'done' : 'todo',
        url: `/activities/${id}/workshop/allocations`,
        detail: `Expected: ${expected}. Submitted: ${work.sent}. To allocate: ${work.unallocated}.`,
      },
      ...(await datesOfSubmission(ctx, place)),
      ...(workshop.auto_switch ? [{ label: 'The assessment phase starts by itself after the deadline', state: 'info' } as const] : []),
    ],
    assessment: [{ label: `Assessments done: ${made} of ${asked}`, state: asked > 0 && made === asked ? 'done' : 'info' }, ...(await datesOfAssessment(ctx, place))],
    evaluation: [
      { label: 'Calculate the grades for submissions', state: work.sent > 0 && work.graded === work.sent ? 'done' : 'todo', detail: `Calculated: ${work.graded} of ${work.sent}` },
      { label: 'Calculate the grades for assessment', state: made > 0 && judged === made ? 'done' : 'todo', detail: `Calculated: ${judged} of ${made}` },
      { label: 'Write a conclusion', state: written(workshop.conclusion), url: edit },
    ],
    closed: [],
  }
}

export async function forStudent(ctx: PersonContext, place: Place): Promise<Tasks> {
  const { activity, workshop } = place
  const { phase } = workshop
  const past = (one: Phase) => phases.indexOf(phase) > phases.indexOf(one)
  const tasks: Tasks = { setup: [], submission: [], assessment: [], evaluation: [], closed: [] }

  const example = ctx.db.selectFrom('workshop_submissions').select('id').where('activity_id', '=', activity.id).where('example_number', '>', 0).limit(1)
  if (workshop.examples_mode !== 'off' && (await example.executeTakeFirst())) {
    const untried = await workshopSubmission.untriedExamples(ctx, activity.id)
    const where = workshop.examples_mode === 'before_assessment' ? 'assessment' : 'submission'
    tasks[where].push({
      label: 'Assess the example submissions',
      state: untried === 0 ? 'done' : past(where) ? 'missed' : 'todo',
      detail: untried > 0 ? `Still to do: ${untried}` : null,
    })
  }

  const sent = (await ownOf(ctx, activity.id)) !== undefined
  const canStill = phase === 'setup' || workshopSubmission.takesNew({ ...workshop, due_at: activity.due_at }) || (phase === 'submission' && isFuture(workshop.submit_from))
  tasks.submission.push({ label: 'Hand in your work', state: sent ? 'done' : canStill ? 'todo' : 'missed' }, ...(await datesOfSubmission(ctx, place)))

  if (phase !== 'setup' && phase !== 'submission') {
    const given = await assessmentsIn(ctx, activity.id)
      .select(['workshop_submissions.user_id as author', 'workshop_assessments.assessed_at'])
      .where('workshop_assessments.user_id', '=', ctx.user.id)
      .execute()
    const [own = [], peers = []] = [given.filter((one) => one.author === ctx.user.id), given.filter((one) => one.author !== ctx.user.id)]
    const open = (some: typeof given) => some.filter((one) => one.assessed_at === null).length
    const late = past('assessment') || isPast(workshop.assess_until)
    const state = (some: typeof given): Task['state'] => (open(some) === 0 ? 'done' : late ? 'missed' : 'todo')

    if (peers.length > 0) tasks.assessment.push({ label: 'Assess the work of others', state: state(peers), detail: `Total: ${peers.length}. Still to do: ${open(peers)}.` })
    if (own.length > 0) tasks.assessment.push({ label: 'Assess your own work', state: state(own) })
  }
  tasks.assessment.push(...(await datesOfAssessment(ctx, place)))
  return tasks
}
