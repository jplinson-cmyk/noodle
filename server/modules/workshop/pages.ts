import { round } from '../../../shared/grades.ts'
import { allocationDefaults, allocationText } from '../../../shared/workshop.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import { itemFor } from '../../core/gradebook.ts'
import { choices, groupMode, limit, visibleGroups } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { activity as activityRights, allow, canMark, canTeach, course as courseRights, isYes, workshopSubmission as rights } from '../../rights/index.ts'
import { assessingPercents, finalPercent, finalQuality, formInUse, formReady, pointsOf, referenceOf, shownGrade } from './grading.ts'
import { ownOf, submissionsOf } from './submissions.ts'
import { forStaff, forStudent } from './tasks.ts'
import { type Assessment, assessmentsIn, type Criterion, criteriaOf, type Place, type Submission, secondItem, studentsOf } from './workshop.ts'

/** What each page shows. Callers ask for the right to open the page first. */

const perPage = 25

/** Phases and grades concern everyone, so they are not for staff who only reach some groups. */
export const runsAll = async (ctx: Context, { activity, course }: Place): Promise<boolean> =>
  isYes(await courseRights.viewGradebook(ctx, course)) && (await visibleGroups(ctx, activity)) === null

/** 404 for a submission of another workshop. */
export const findSubmission = async (ctx: Context, activityId: number, id: number): Promise<Submission> =>
  found(await submissionsOf(ctx, activityId).where('id', '=', id).executeTakeFirst())

/** Staff of some groups do not learn who is in the others. */
const unknownName = 'Someone in another group'
async function namesFor(ctx: Context, { activity }: Place, people: { id: number; name: string }[]): Promise<(person: { id: number; name: string }) => string> {
  if (people.length === 0 || (await visibleGroups(ctx, activity)) === null) return ({ name }) => name
  const near = await ctx.db
    .selectFrom('users')
    .select('users.id')
    .where('users.id', '=', oneOf(people.map(({ id }) => id)))
    .where(await limit(ctx, activity, 'users.id'))
    .execute()
  const known = new Set(near.map(({ id }) => id))
  return ({ id, name }) => (known.has(id) ? name : unknownName)
}

const nameOf = async (ctx: Context, userId: number): Promise<string> => (await ctx.db.selectFrom('users').select('name').where('id', '=', userId).executeTakeFirstOrThrow()).name

const isLate = ({ activity }: Place, submittedAt: Date): boolean => activity.due_at !== null && submittedAt > activity.due_at

/** One piece of work to read. */
async function work(ctx: Context, place: Place, one: Submission) {
  const example = rights.isExample(one)
  return {
    id: one.id,
    title: one.title,
    body: one.body,
    example,
    author: example ? null : await nameOf(ctx, one.user_id),
    submitted_at: one.submitted_at,
    late: !example && isLate(place, one.submitted_at),
    files: (await files.of(ctx, 'workshop_submission', one.id, 'work')).map(files.view),
  }
}

/** The assessment form to read or fill in. */
const shownCriteria = (criteria: Criterion[]) =>
  criteria.map(({ id, description, max_points, weight, no_label, yes_label, levels }) => ({
    id,
    description,
    max_points,
    weight,
    no_label: no_label ?? 'No',
    yes_label: yes_label ?? 'Yes',
    levels: levels.map((level) => ({ id: level.id, definition: level.definition, points: level.points })),
  }))

/** What somebody filled in, by criterion id. */
async function filled(ctx: Context, assessments: Assessment[]) {
  const scores = await ctx.db
    .selectFrom('workshop_scores')
    .select(['workshop_assessment_id', 'workshop_criterion_id', 'points', 'workshop_level_id as level', 'comment'])
    .where('workshop_assessment_id', '=', oneOf(assessments.map((one) => one.id)))
    .execute()
  const of = Map.groupBy(scores, (score) => score.workshop_assessment_id)
  return (one: Assessment) => ({
    feedback: one.feedback,
    answers: Object.fromEntries((of.get(one.id) ?? []).map(({ workshop_criterion_id, points, level, comment }) => [workshop_criterion_id, { points, level, comment }])),
  })
}

// ---- The home page

export async function home(ctx: PersonContext, place: Place) {
  const { activity, course, workshop } = place
  const { phase } = workshop
  const staff = await canMark(ctx, course)
  const runs = await runsAll(ctx, place)
  const canSubmit = !staff && isYes(await rights.create(ctx, activity))
  const readsSubmission = phase === 'submission' || (staff ? phase === 'setup' : canSubmit)
  const readsAssessment = phase === 'assessment' || (staff && phase === 'setup')

  return {
    phase,
    staff,
    runsAll: runs,
    tasks: await (staff ? forStaff : forStudent)(ctx, place),
    conclusion: phase === 'closed' ? workshop.conclusion : null,
    submission_instructions: readsSubmission ? workshop.submission_instructions : null,
    assessment_instructions: readsAssessment ? workshop.assessment_instructions : null,
    strictness: runs && phase === 'evaluation' ? workshop.strictness : null,
    examples: await examples(ctx, place, staff),
    own: staff || phase === 'setup' ? null : { ...(await ownWork(ctx, place)), canSubmit, toAssess: phase === 'submission' ? [] : await toAssess(ctx, place) },
    marks: !staff && phase === 'closed' ? await marks(ctx, place) : null,
    published: phase === 'closed' ? await published(ctx, place) : [],
  }
}

/** done: has a reference assessment, or for a student: tried. open: the reader can assess it, or compare. */
async function examples(ctx: PersonContext, { activity, workshop }: Place, staff: boolean) {
  const { phase, examples_mode } = workshop
  if (examples_mode === 'off' || (!staff && phase === 'setup')) return null
  const edits = isYes(await activityRights.update(ctx, activity))
  const rows = await ctx.db
    .selectFrom('workshop_submissions as example')
    .select(['id', 'title'])
    .select((eb) => {
      const assessed = eb.selectFrom('workshop_assessments as one').select('one.id').whereRef('one.workshop_submission_id', '=', 'example.id')
      return [eb.exists(assessed.where('one.weight', '>', 0)).as('reference'), eb.exists(assessed.where('one.weight', '=', 0).where('one.user_id', '=', ctx.user.id)).as('mine')]
    })
    .where('activity_id', '=', activity.id)
    .where('example_number', '>', 0)
    .orderBy('id')
    .execute()
  if (!edits && rows.length === 0) return null
  return {
    canEdit: edits,
    list: rows.map(({ id, title, reference, mine }) => ({
      id,
      title,
      done: Boolean(staff ? reference : mine),
      open: staff ? edits && phase !== 'closed' : Boolean(mine || (reference && (phase === 'submission' || phase === 'assessment'))),
    })),
  }
}

async function ownWork(ctx: PersonContext, place: Place) {
  const own = await ownOf(ctx, place.activity.id)
  return { work: own ? await work(ctx, place, own) : null, canChange: own !== undefined && isYes(await rights.update(ctx, own)) }
}

async function toAssess(ctx: PersonContext, { activity }: Place) {
  const rows = await assessmentsIn(ctx, activity.id)
    .innerJoin('users as author', 'author.id', 'workshop_submissions.user_id')
    .select(['workshop_submissions.id', 'workshop_submissions.title', 'workshop_submissions.user_id', 'author.name', 'workshop_assessments.assessed_at'])
    .where('workshop_assessments.user_id', '=', ctx.user.id)
    .orderBy('workshop_assessments.id')
    .execute()
  return rows.map(({ id, title, user_id, name, assessed_at }) => ({ id, title, author: user_id === ctx.user.id ? null : name, done: assessed_at !== null }))
}

async function marks(ctx: PersonContext, place: Place) {
  const second = await secondItem(ctx, place)
  const list = [{ label: 'Grade for submission', item: await itemFor(ctx, place.activity) }, ...(second ? [{ label: 'Grade for assessment', item: second }] : [])]
  const own = await Promise.all(list.map(async ({ label, item }) => ({ label, max: item.max_points, ...(await shownGrade(ctx, item, ctx.user.id)) })))
  return own.flatMap(({ shown, points, ...mark }) => (shown && points !== null ? [{ ...mark, points }] : []))
}

/** Work staff chose to show to everyone, once the workshop is closed. */
const published = async (ctx: PersonContext, { activity }: Place) =>
  ctx.db
    .selectFrom('workshop_submissions')
    .innerJoin('users', 'users.id', 'workshop_submissions.user_id')
    .select(['workshop_submissions.id', 'workshop_submissions.title', 'users.name as author'])
    .where('activity_id', '=', activity.id)
    .where('is_published', '=', true)
    .where('example_number', '=', 0)
    .where(await limit(ctx, activity, 'workshop_submissions.user_id'))
    .orderBy('title')
    .orderBy('workshop_submissions.id')
    .execute()

// ---- Lists of students

type Listing = { group: number | null; page: number }

/** One page of the students the reader may see here, or of one of their groups. */
async function studentsOn(ctx: Context, { activity, course }: Place, { group, page }: Listing) {
  const options = await choices(ctx, activity)
  // A group that was deleted or that this person has left is no choice any more.
  const chosen = options.some((one) => one.id === group) ? group : null
  const mode = groupMode(activity, course)
  const all = studentsOf(ctx, course.id).where(await limit(ctx, activity, 'users.id', chosen))
  const { total } = await all.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const students = await all
    .select(['users.id', 'users.name'])
    .orderBy('users.name')
    .orderBy('users.id')
    .limit(perPage)
    .offset((page - 1) * perPage)
    .execute()
  return {
    students,
    total,
    perPage,
    groups: { mode, chosen, options: options.map(({ id, name }) => ({ id, name })), everyone: mode === 'visible' || (await canTeach(ctx, course)) },
  }
}

/** Every assessment that these people got or made, with both names. */
const assessmentsAround = (ctx: Context, activityId: number, ids: number[]) =>
  assessmentsIn(ctx, activityId)
    .innerJoin('users as author', 'author.id', 'workshop_submissions.user_id')
    .innerJoin('users as reviewer', 'reviewer.id', 'workshop_assessments.user_id')
    .selectAll('workshop_assessments')
    .select(['workshop_submissions.user_id as author_id', 'author.name as author', 'reviewer.name as reviewer'])
    .where((eb) => eb.or([eb('workshop_submissions.user_id', '=', oneOf(ids)), eb('workshop_assessments.user_id', '=', oneOf(ids))]))
    .orderBy('workshop_assessments.id')
    .execute()

const bothOf = (around: { author_id: number; author: string; user_id: number; reviewer: string }[]) =>
  around.flatMap((one) => [
    { id: one.author_id, name: one.author },
    { id: one.user_id, name: one.reviewer },
  ])

const workOf = async (ctx: Context, activityId: number, ids: number[]): Promise<Map<number, Submission>> => {
  const rows = await submissionsOf(ctx, activityId).where('example_number', '=', 0).where('user_id', '=', oneOf(ids)).execute()
  return new Map(rows.map((one) => [one.user_id, one]))
}

/** One page of students with everything they received and gave. */
export async function report(ctx: Context, place: Place, listing: Listing) {
  const { activity, workshop } = place
  const { students, ...list } = await studentsOn(ctx, place, listing)
  const ids = students.map((one) => one.id)
  const graded = workshop.phase !== 'submission'
  const [item, second] = [await itemFor(ctx, activity), await secondItem(ctx, place)]
  const sent = await workOf(ctx, activity.id, ids)
  const around = graded ? await assessmentsAround(ctx, activity.id, ids) : []
  const assessing = graded && second ? await assessingPercents(ctx, activity.id, ids) : new Map<number, number>()

  const named = await namesFor(ctx, place, bothOf(around))
  const line = (one: (typeof around)[number], other: { id: number; name: string }) => ({
    id: one.id,
    points: one.assessed_at ? pointsOf(one.percent, item) : null,
    quality: pointsOf(finalQuality(one), second),
    name: named(other),
  })
  return {
    ...list,
    graded,
    max: item.max_points,
    maxAssessing: second?.max_points ?? null,
    rows: students.map(({ id, name }) => {
      const own = sent.get(id)
      return {
        id,
        name,
        work: own ? { id: own.id, title: own.title, submitted_at: own.submitted_at, late: isLate(place, own.submitted_at) } : null,
        received: around.filter((one) => one.author_id === id).map((one) => line(one, { id: one.user_id, name: one.reviewer })),
        points: graded ? pointsOf(finalPercent(own), item) : null,
        changed: graded && (own?.override_percent ?? null) !== null,
        given: around.filter((one) => one.user_id === id).map((one) => line(one, { id: one.author_id, name: one.author })),
        assessing: workshop.phase === 'assessment' ? null : pointsOf(assessing.get(id), second),
      }
    }),
  }
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export async function allocations(ctx: Context, place: Place, listing: Listing) {
  const { activity, course, workshop } = place
  const { students, ...list } = await studentsOn(ctx, place, listing)
  const ids = students.map((one) => one.id)
  const sent = await workOf(ctx, activity.id, ids)
  const around = await assessmentsAround(ctx, activity.id, ids)
  const named = await namesFor(ctx, place, bothOf(around))
  const authors = await ctx.db
    .selectFrom('workshop_submissions')
    .innerJoin('users', 'users.id', 'workshop_submissions.user_id')
    .select(['workshop_submissions.id', 'users.name'])
    .where('activity_id', '=', activity.id)
    .where('example_number', '=', 0)
    .where(await limit(ctx, activity, 'workshop_submissions.user_id'))
    .execute()
  const reviewers = await studentsOf(ctx, course.id)
    .select(['users.id', 'users.name'])
    .where(await limit(ctx, activity, 'users.id'))
    .execute()
  // Random allocation touches everyone, so it is not for staff who only reach some groups.
  const everyone = await runsAll(ctx, place)
  const plan = workshop.scheduled_allocation

  return {
    ...list,
    phase: workshop.phase,
    due_at: activity.due_at,
    self_assessment: workshop.self_assessment,
    plan: everyone ? { enabled: plan !== null, options: { ...allocationDefaults, ...plan }, outcome: plan?.result ? allocationText(plan.result) : null } : null,
    authors: authors.sort((a, b) => byName.compare(a.name, b.name)),
    reviewers: reviewers.sort((a, b) => byName.compare(a.name, b.name)),
    rows: students.map(({ id, name }) => ({
      id,
      name,
      title: sent.get(id)?.title ?? null,
      assessedBy: around.filter((one) => one.author_id === id).map((one) => ({ id: one.id, name: named({ id: one.user_id, name: one.reviewer }), done: one.assessed_at !== null })),
      assesses: around.filter((one) => one.user_id === id).map((one) => ({ id: one.id, name: named({ id: one.author_id, name: one.author }) })),
    })),
  }
}

// ---- Handing in

/** own: null for a new one. Callers looked at rights.create or rights.update. */
export async function submissionForm(ctx: Context, { course, workshop }: Place, own: Submission | null, example: boolean) {
  const { text_mode, files_mode, max_files } = workshop
  return {
    id: own?.id ?? null,
    title: own?.title ?? '',
    body: own?.body ?? '',
    files: own ? (await files.of(ctx, 'workshop_submission', own.id, 'work')).map(files.view) : [],
    instructions: example ? null : workshop.submission_instructions,
    text_mode,
    files_mode,
    max_files,
    maxMb: await limitMb(ctx, course),
    canDelete: own !== null && isYes(await rights.delete(ctx, own)),
  }
}

// ---- One submission with its assessments

export async function submission(ctx: PersonContext, place: Place, one: Submission) {
  const { activity, course, workshop } = place
  const staff = await canMark(ctx, course)
  const example = rights.isExample(one)
  const [item, second] = [await itemFor(ctx, activity), await secondItem(ctx, place)]
  // The writer reads what others said once everything is closed, without their names, unless staff hide the grade.
  const finished = !staff && !example && workshop.phase === 'closed' && one.user_id === ctx.user.id
  const shown = finished && (await shownGrade(ctx, item, ctx.user.id)).shown
  const evaluates = isYes(await rights.evaluate(ctx, one))

  const rows =
    (staff || shown) && !example
      ? await ctx.db
          .selectFrom('workshop_assessments')
          .innerJoin('users', 'users.id', 'workshop_assessments.user_id')
          .selectAll('workshop_assessments')
          .select('users.name')
          .where('workshop_submission_id', '=', one.id)
          .orderBy('workshop_assessments.id')
          .execute()
      : []
  const read = await filled(ctx, rows)
  const named = await namesFor(
    ctx,
    place,
    rows.map((row) => ({ id: row.user_id, name: row.name })),
  )

  return {
    work: await work(ctx, place, one),
    staff,
    canChange: isYes(await rights.update(ctx, one)),
    canAssess: isYes(await rights.assess(ctx, one)),
    heldBack: finished && !shown,
    max: item.max_points,
    maxAssessing: staff ? (second?.max_points ?? null) : null,
    points: staff && !example ? pointsOf(finalPercent(one), item) : null,
    evaluation: evaluates ? { points: pointsOf(one.override_percent, item), feedback: one.feedback, publish: one.is_published } : null,
    strategy: workshop.strategy,
    criteria: rows.length > 0 ? shownCriteria(await criteriaOf(ctx, activity.id)) : [],
    assessments: rows.map((row) => ({
      id: row.id,
      by: staff ? named({ id: row.user_id, name: row.name }) : null,
      own: row.user_id === one.user_id,
      done: row.assessed_at !== null,
      points: row.assessed_at ? pointsOf(row.percent, item) : null,
      quality: staff ? pointsOf(finalQuality(row), second) : null,
      ...read(row),
      review: evaluates && row.user_id !== ctx.user.id ? { weight: row.weight, points: pointsOf(row.quality_override, second), feedback: row.reviewer_feedback } : null,
    })),
  }
}

/** One person's own assessment of one submission: to fill in while that is allowed, afterwards to read. */
export async function assessing(ctx: PersonContext, place: Place, one: Submission) {
  const { activity, course, workshop } = place
  const staff = await canMark(ctx, course)
  const example = rights.isExample(one)
  // For an example, all staff share one assessment: the reference.
  const reference = example ? await referenceOf(ctx, one.id) : undefined
  const own =
    example && staff
      ? reference
      : await ctx.db.selectFrom('workshop_assessments').selectAll().where('workshop_submission_id', '=', one.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
  const done = own !== undefined && own.assessed_at !== null

  const answer = await rights.assess(ctx, one)
  // Not yet, or no longer: the page itself says why. A refusal without a reason is an error page.
  if (!done && typeof answer === 'string') allow(answer)
  const criteria = await criteriaOf(ctx, activity.id)
  const ready = formReady(workshop, criteria)
  const canFill = isYes(answer) && ready
  const compared = example && !staff && done ? reference : undefined
  const read = await filled(
    ctx,
    [own, compared].filter((row) => row !== undefined),
  )

  const second = done && !example && workshop.phase === 'closed' ? await secondItem(ctx, place) : null
  const quality = done && !example && workshop.phase === 'closed' && (second === null || (await shownGrade(ctx, second, ctx.user.id)).shown)
  return {
    work: await work(ctx, place, one),
    asReference: example && staff,
    ready,
    canAssess: isYes(answer),
    refusal: done || typeof answer === 'string' ? null : answer.no,
    instructions: canFill ? workshop.assessment_instructions : null,
    strategy: workshop.strategy,
    feedback_mode: workshop.feedback_mode,
    criteria: canFill || done ? shownCriteria(criteria) : [],
    own: own ? { ...read(own), done, percent: done ? round(own.percent ?? 0, 2) : null } : null,
    reference: compared ? { ...read(compared), percent: round(compared.percent ?? 0, 2) } : null,
    quality: quality && own ? { points: pointsOf(finalQuality(own), second), max: second?.max_points ?? null, feedback: own.reviewer_feedback } : null,
    next: example ? null : await nextOf(ctx, activity.id, one.id),
  }
}

/** The next piece of work this person still has to assess. */
export const nextOf = async (ctx: PersonContext, activityId: number, exceptId: number): Promise<number | null> => {
  const next = await assessmentsIn(ctx, activityId)
    .select('workshop_submissions.id')
    .where('workshop_assessments.user_id', '=', ctx.user.id)
    .where('workshop_assessments.assessed_at', 'is', null)
    .where('workshop_submissions.id', '!=', exceptId)
    .orderBy('workshop_assessments.id')
    .executeTakeFirst()
  return next?.id ?? null
}

// ---- The assessment form

export async function form(ctx: Context, { activity, workshop }: Place) {
  const criteria = await criteriaOf(ctx, activity.id)
  return {
    strategy: workshop.strategy,
    inUse: await formInUse(ctx, activity.id),
    rows: criteria.map(({ description, max_points, weight, no_label, yes_label, levels }) => ({
      description,
      max_points,
      weight,
      no_label: no_label ?? '',
      yes_label: yes_label ?? '',
      levels: levels.map(({ definition, points }) => ({ definition, points })),
    })),
    /** For 1, 2, 3 and more mistakes. */
    error_grades: Object.entries(workshop.error_grades ?? {})
      .map(([count, grade]) => ({ count: Number(count), grade: Number(grade) }))
      .sort((a, b) => a.count - b.count)
      .map((line) => line.grade),
  }
}
