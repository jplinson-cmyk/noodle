import { z } from 'zod'
import { allocationSchema, assessmentSchema, formSchema, gradeSchema, phases, reviewSchema, workSchema } from '../../../shared/workshop.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { type Item, itemFor } from '../../core/gradebook.ts'
import { limit, reaches } from '../../core/groups.ts'
import { person, router } from '../../core/trpc.ts'
import { activity as activityRights, allow, canTeach, course as courseRights, workshopSubmission as rights } from '../../rights/index.ts'
import * as allocation from './allocation.ts'
import { saveForm } from './form.ts'
import * as grading from './grading.ts'
import * as pages from './pages.ts'
import { changePhase } from './phases.ts'
import * as submissions from './submissions.ts'
import { assessmentsIn, changeWorkshop, criteriaOf, type Place, placeOf, secondItem, studentsOf } from './workshop.ts'

// The screens send 0 for an address that holds no number, which is then a 404.
const id = z.number().int().min(0)
const inWorkshop = z.object({ activityId: id })
const oneWork = inWorkshop.extend({ id })
const listing = inWorkshop.extend({ group: id.nullable().default(null), page: z.number().int().min(1).max(100_000).default(1) })

/** Changes one workshop: all or nothing, and with the workshop held still. */
const change = <Result>(ctx: PersonContext, activityId: number, hold: 'use' | 'change', work: (ctx: PersonContext, place: Place) => Promise<Result>): Promise<Result> =>
  inTransaction(ctx, async (ctx) => work(ctx, await placeOf(ctx, activityId, hold)))

/** Who assesses whom is for staff. */
async function staffOnly(ctx: PersonContext, { activity, course }: Place): Promise<void> {
  allow(await activityRights.view(ctx, activity))
  allow(await courseRights.viewGradebook(ctx, course))
}

async function runsAll(ctx: PersonContext, place: Place): Promise<void> {
  await staffOnly(ctx, place)
  if (!(await pages.runsAll(ctx, place))) refuse()
}

/** Marks from 0 to the maximum of this column. */
function atMost(item: Pick<Item, 'max_points'> | null, points: number | null): void {
  if (points !== null && points > (item?.max_points ?? 0)) fieldErrors({ points: `Enter a grade from 0 to ${item?.max_points ?? 0}.` })
}

const exampleOf = async (ctx: PersonContext, activityId: number, exampleId: number) =>
  found(await submissions.submissionsOf(ctx, activityId).where('id', '=', exampleId).where('example_number', '>', 0).executeTakeFirst())

export const workshopRouter = router({
  header: person.input(inWorkshop).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    allow(await activityRights.view(ctx, place.activity))
    return pages.header(ctx, place)
  }),

  home: person.input(inWorkshop).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    allow(await activityRights.view(ctx, place.activity))
    return pages.home(ctx, place)
  }),

  /** For staff, from the submission phase on. */
  report: person.input(listing).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    await staffOnly(ctx, place)
    return pages.report(ctx, place, input)
  }),

  changePhase: person.input(inWorkshop.extend({ to: z.enum(phases) })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, place) => {
      await runsAll(ctx, place)
      if (input.to === 'assessment' && !grading.formReady(place.workshop, await criteriaOf(ctx, input.activityId))) {
        fieldErrors({ phase: 'Nobody can assess yet: finish the assessment form first. It must fit the grading strategy.' })
      }
      await changePhase(ctx, place, input.to)
    }),
  ),

  calculate: person.input(inWorkshop.extend({ strictness: z.number().int().min(1).max(5) })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, place) => {
      await runsAll(ctx, place)
      if (place.workshop.phase !== 'evaluation') refuse()
      await changeWorkshop(ctx, input.activityId, { strictness: input.strictness })
      await grading.calculate(ctx, { ...place.workshop, strictness: input.strictness })
    }),
  ),

  // ---- Handing in

  /** example: its id, 'new', or null for one's own work. */
  submissionForm: person.input(inWorkshop.extend({ example: z.union([id, z.literal('new')]).nullable() })).query(async ({ ctx, input: { activityId, example } }) => {
    const place = await placeOf(ctx, activityId)
    if (example === null) {
      const own = await submissions.ownOf(ctx, activityId)
      allow(own ? await rights.update(ctx, own) : await rights.create(ctx, place.activity))
      return pages.submissionForm(ctx, place, own ?? null, false)
    }
    allow(await activityRights.update(ctx, place.activity))
    return pages.submissionForm(ctx, place, example === 'new' ? null : await exampleOf(ctx, activityId, example), true)
  }),

  submit: person.input(inWorkshop.extend(workSchema.shape)).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'use', async (ctx, place) => {
      const own = await submissions.ownOf(ctx, input.activityId)
      allow(own ? await rights.update(ctx, own) : await rights.create(ctx, place.activity))
      await submissions.save(ctx, place, own ?? null, input, false)
    }),
  ),

  /** id: null for a new one. Held for a change, so two new examples do not get the same number. */
  saveExample: person.input(inWorkshop.extend({ id: id.nullable(), ...workSchema.shape })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, place) => {
      allow(await activityRights.update(ctx, place.activity))
      const saved = await submissions.save(ctx, place, input.id === null ? null : await exampleOf(ctx, input.activityId, input.id), input, true)
      return { id: saved.id }
    }),
  ),

  /** Held for a change, so nobody assesses it in the meantime. */
  deleteSubmission: person.input(oneWork).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, { activity }) => {
      const one = await pages.findSubmission(ctx, input.activityId, input.id)
      allow(await rights.view(ctx, one))
      allow(await rights.delete(ctx, one))
      await submissions.remove(ctx, activity, [one])
    }),
  ),

  // ---- One submission

  submission: person.input(oneWork).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    const one = await pages.findSubmission(ctx, input.activityId, input.id)
    allow(await rights.view(ctx, one))
    return pages.submission(ctx, place, one)
  }),

  saveGrade: person.input(oneWork.extend(gradeSchema.shape)).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'use', async (ctx, place) => {
      const one = await pages.findSubmission(ctx, input.activityId, input.id)
      allow(await rights.view(ctx, one))
      allow(await rights.evaluate(ctx, one))
      const item = await itemFor(ctx, place.activity)
      atMost(item, input.points)
      await grading.override(ctx, place, one, grading.percentFrom(input.points, item), input.feedback, input.publish)
    }),
  ),

  saveReview: person.input(oneWork.extend({ assessmentId: id, ...reviewSchema.shape })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, place) => {
      const one = await pages.findSubmission(ctx, input.activityId, input.id)
      allow(await rights.view(ctx, one))
      allow(await rights.evaluate(ctx, one))
      const assessment = found(
        await ctx.db.selectFrom('workshop_assessments').selectAll().where('id', '=', input.assessmentId).where('workshop_submission_id', '=', one.id).executeTakeFirst(),
      )
      // Nobody grades their own assessment.
      if (assessment.user_id === ctx.user.id) refuse()
      const second = await secondItem(ctx, place)
      atMost(second, input.points)
      await grading.overrideAssessing(ctx, place, assessment, input.weight, grading.percentFrom(input.points, second), input.feedback)
    }),
  ),

  // ---- Assessing

  assessment: person.input(oneWork).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    const one = await pages.findSubmission(ctx, input.activityId, input.id)
    allow(await rights.view(ctx, one))
    return pages.assessing(ctx, place, one)
  }),

  /** Answers with the next piece of work this person still has to assess. */
  assess: person.input(oneWork.extend({ answers: z.unknown(), feedback: z.unknown() })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'use', async (ctx, place) => {
      const one = await pages.findSubmission(ctx, input.activityId, input.id)
      allow(await rights.view(ctx, one))
      allow(await rights.assess(ctx, one))
      const criteria = await criteriaOf(ctx, input.activityId)
      if (!grading.formReady(place.workshop, criteria)) refuse('The assessment form is not ready yet.')
      const given = assessmentSchema({ ...place.workshop, criteria }).safeParse(input)
      // The first problem of each field is the one to show.
      if (!given.success) return fieldErrors(Object.fromEntries(given.error.issues.toReversed().map((issue) => [issue.path.join('.'), issue.message])))
      await grading.assess(ctx, place, one, given.data, rights.isExample(one) && (await canTeach(ctx, place.course)))
      return { next: await pages.nextOf(ctx, input.activityId, one.id) }
    }),
  ),

  // ---- Who assesses whom

  allocations: person.input(listing).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    await staffOnly(ctx, place)
    return pages.allocations(ctx, place, input)
  }),

  /** author: the id of the submission. */
  allocate: person.input(inWorkshop.extend({ author: id.nullable(), reviewer: id.nullable() })).mutation(({ ctx, input: { activityId, author, reviewer } }) =>
    change(ctx, activityId, 'use', async (ctx, place) => {
      await staffOnly(ctx, place)
      const { activity, course, workshop } = place
      if (author === null || reviewer === null) {
        return fieldErrors({ ...(author === null && { author: 'Choose a person.' }), ...(reviewer === null && { reviewer: 'Choose a person.' }) })
      }
      const work = found(
        await submissions
          .submissionsOf(ctx, activityId)
          .where('id', '=', author)
          .where('example_number', '=', 0)
          .where(await limit(ctx, activity, 'user_id'))
          .executeTakeFirst(),
      )
      found(
        await studentsOf(ctx, course.id)
          .select('users.id')
          .where('users.id', '=', reviewer)
          .where(await limit(ctx, activity, 'users.id'))
          .executeTakeFirst(),
      )
      if (work.user_id === reviewer && !workshop.self_assessment) fieldErrors({ reviewer: 'Self-assessment is off in this workshop, so choose someone else.' })
      if (!(await allocation.allocate(ctx, place, work, reviewer))) fieldErrors({ reviewer: 'This person already assesses that work.' })
    }),
  ),

  /** id: of the assessment. */
  deallocate: person.input(oneWork).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'use', async (ctx, place) => {
      await staffOnly(ctx, place)
      const one = await assessmentsIn(ctx, input.activityId)
        .select(['workshop_assessments.id', 'workshop_submission_id', 'workshop_assessments.user_id', 'workshop_submissions.user_id as author'])
        .where('workshop_assessments.id', '=', input.id)
        .executeTakeFirst()
      await allocation.deallocate(ctx, place, found(one && (await reaches(ctx, place.activity, one.author)) ? one : null))
    }),
  ),

  allocateAtRandom: person.input(inWorkshop.extend(allocationSchema.shape)).mutation(({ ctx, input: { activityId, ...options } }) =>
    change(ctx, activityId, 'change', async (ctx, place) => {
      await runsAll(ctx, place)
      return allocation.allocateAtRandom(ctx, place, options)
    }),
  ),

  schedule: person.input(inWorkshop.extend({ enabled: z.boolean(), ...allocationSchema.shape })).mutation(({ ctx, input: { activityId, enabled, ...options } }) =>
    change(ctx, activityId, 'change', async (ctx, place) => {
      await runsAll(ctx, place)
      if (enabled && !place.activity.due_at) fieldErrors({ enabled: 'Set a due date for submissions first.' })
      // Saving it again makes it run again after the deadline.
      await changeWorkshop(ctx, activityId, { scheduled_allocation: enabled ? JSON.stringify({ enabled, ...options }) : null })
    }),
  ),

  // ---- The assessment form

  form: person.input(inWorkshop).query(async ({ ctx, input }) => {
    const place = await placeOf(ctx, input.activityId)
    allow(await activityRights.update(ctx, place.activity))
    return pages.form(ctx, place)
  }),

  saveForm: person.input(z.object({ activityId: id, form: formSchema })).mutation(({ ctx, input }) =>
    change(ctx, input.activityId, 'change', async (ctx, place) => {
      allow(await activityRights.update(ctx, place.activity))
      await saveForm(ctx, place, input.form)
    }),
  ),
})
