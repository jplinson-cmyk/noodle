import { z } from 'zod'
import { upload } from './files.ts'
import { round } from './grades.ts'

/** The words and forms of the workshop that server and browser both use. */

/** In the order of the planner. */
export const phases = ['setup', 'submission', 'assessment', 'evaluation', 'closed'] as const
export type Phase = (typeof phases)[number]
export const phaseLabels: Record<Phase, string> = {
  setup: 'Setup phase',
  submission: 'Submission phase',
  assessment: 'Assessment phase',
  evaluation: 'Grading evaluation phase',
  closed: 'Closed',
}

export const strategies = ['accumulative', 'comments', 'errors', 'rubric'] as const
export type Strategy = (typeof strategies)[number]
export const strategyLabels: Record<Strategy, string> = {
  accumulative: 'Accumulative grading',
  comments: 'Comments',
  errors: 'Number of errors',
  rubric: 'Rubric',
}

/** How hard the comparison with the best assessment is. */
export const strictnessLabels = { 1: 'Very lax', 2: 'Lax', 3: 'Fair', 4: 'Strict', 5: 'Very strict' } as const

export const modes = ['off', 'optional', 'required'] as const
export const examplesModes = ['off', 'voluntary', 'before_submission', 'before_assessment'] as const

/** One line of the phase planner. */
export type Task = { label: string; state: 'done' | 'todo' | 'missed' | 'info'; detail?: string | null; url?: string | null }

const atMost = (most: number) => `Use at most ${most} characters.`
const text = (most: number) => z.string().trim().max(most, atMost(most))
/** Empty becomes null. */
const optional = (most: number) =>
  text(most)
    .nullish()
    .transform((value) => value || null)
const decimal = z.number({ error: 'Enter a number.' }).multipleOf(0.01, 'Use at most 2 decimals.')
const whole = (from: number, to: number) => {
  const message = `Enter a whole number from ${from} to ${to}.`
  return z.number({ error: message }).int(message).min(from, message).max(to, message)
}
const points = decimal.min(0, 'Enter 0 or more.').max(999_999, 'Enter at most 999999.')
/** What the field for date and time gives. The server reads it with time.toUtc, which says so when it is no date. */
const localTime = z
  .string()
  .max(16, 'This is not a date.')
  .nullable()
  .transform((value) => value || null)

export const settingsSchema = z
  .object({
    strategy: z.enum(strategies),
    submission_points: points.positive('Enter more than 0.'),
    pass_points: points.nullable(),
    /** 0: no grade for assessing. */
    assessment_points: points,
    submission_instructions: optional(50_000),
    text_mode: z.enum(modes),
    files_mode: z.enum(modes),
    max_files: whole(1, 7),
    late_submissions: z.boolean(),
    assessment_instructions: optional(50_000),
    self_assessment: z.boolean(),
    feedback_mode: z.enum(modes),
    conclusion: optional(50_000),
    examples_mode: z.enum(examplesModes),
    auto_switch: z.boolean(),
    submit_from: localTime,
    assess_from: localTime,
    assess_until: localTime,
  })
  .refine((one) => one.pass_points === null || one.pass_points <= one.submission_points, {
    path: ['pass_points'],
    error: 'The pass mark cannot be more than the grade for submission.',
  })
  .refine((one) => one.text_mode !== 'off' || one.files_mode !== 'off', { path: ['files_mode'], error: 'Allow text, files or both.' })
export type Settings = z.infer<typeof settingsSchema>

export const defaults: Settings = {
  strategy: 'accumulative',
  submission_points: 80,
  pass_points: null,
  assessment_points: 20,
  submission_instructions: null,
  text_mode: 'optional',
  files_mode: 'optional',
  max_files: 1,
  late_submissions: false,
  assessment_instructions: null,
  self_assessment: false,
  feedback_mode: 'optional',
  conclusion: null,
  examples_mode: 'off',
  auto_switch: false,
  submit_from: null,
  assess_from: null,
  assess_until: null,
}

// ---- Handing in

/** Own work or an example. What the settings of the workshop ask for is checked on the server. */
export const workSchema = z.object({
  title: text(200).min(1, 'Enter a title.'),
  body: z.string().max(200_000, atMost(200_000)).nullish(),
  uploads: z.array(upload).max(7, 'Choose at most 7 files.').default([]),
  /** Saved files to delete, by id. */
  removed: z.array(z.number().int()).max(7).default([]),
})
export type Work = z.infer<typeof workSchema>

export const filesText = (most: number): string => (most === 1 ? 'You can hand in 1 file.' : `You can hand in up to ${most} files.`)

// ---- The assessment form

export const mostCriteria = 30
export const mostLevels = 10
/** With heavy weights a form could count more mistakes than anybody can read a table of. */
const mostMistakes = 200

const description = z.string({ error: 'Write a description.' }).trim().min(1, 'Write a description.').max(10_000, atMost(10_000))
const weight = whole(1, 16)
const word = optional(50)
const level = z.object({
  definition: z.string().trim().min(1, 'Describe this level.').max(2000, atMost(2000)),
  points: decimal.min(0, 'Enter a number from 0 to 1000.').max(1000, 'Enter a number from 0 to 1000.'),
})
const rows = <Row extends z.ZodType>(row: Row) => z.array(row).min(1, 'Add at least one criterion.').max(mostCriteria, `Use at most ${mostCriteria} criteria.`)

type Weighed = { description?: string | null; weight?: number | null }
/** How many mistakes one assessment can hold: a statement with weight 2 counts as two. */
export const mistakesIn = (rows: Weighed[]): number =>
  Math.min(
    mostMistakes,
    rows.filter((row) => row.description?.trim()).reduce((sum, row) => sum + Math.max(0, Math.trunc(row.weight ?? 0)), 0),
  )
/** One grade in percent for 1, 2, 3 and more mistakes, evenly spread down to 0. */
export const evenGrades = (most: number): number[] => Array.from({ length: most }, (_, index) => round(100 - (100 * (index + 1)) / most))

/** What a teacher writes, one shape for each strategy. */
export const formSchema = z.discriminatedUnion('strategy', [
  z.object({
    strategy: z.literal('accumulative'),
    rows: rows(z.object({ description, max_points: decimal.positive('Enter more than 0.').max(1000, 'Enter at most 1000.'), weight })),
  }),
  z.object({ strategy: z.literal('comments'), rows: rows(z.object({ description })) }),
  z
    .object({
      strategy: z.literal('errors'),
      rows: rows(z.object({ description, weight, no_label: word, yes_label: word })),
      error_grades: z.array(decimal.min(0, 'Enter a number from 0 to 100.').max(100, 'Enter a number from 0 to 100.')).max(mostMistakes),
    })
    .refine((form) => form.error_grades.length === mistakesIn(form.rows), { path: ['error_grades'], error: 'Enter a grade for each number of mistakes.' }),
  z.object({
    strategy: z.literal('rubric'),
    rows: rows(
      z.object({
        description,
        levels: z
          .array(level)
          .max(mostLevels, `Use at most ${mostLevels} levels.`)
          .refine((levels) => new Set(levels.map((one) => one.points)).size > 1, 'Add at least two levels with different points.'),
      }),
    ),
  }),
])
export type FormInput = z.infer<typeof formSchema>

// ---- An assessment

/** The form as somebody who assesses reads it. */
export type AssessmentForm = {
  strategy: Strategy
  feedback_mode: (typeof modes)[number]
  criteria: { id: number; max_points: number; levels: { id: number; points: number }[] }[]
}

/** Checks what somebody filled in against this form. The answers are kept by criterion id. */
export function assessmentSchema({ strategy, feedback_mode, criteria }: AssessmentForm) {
  const notAsked = z.null().catch(null)
  const answer = ({ max_points, levels }: AssessmentForm['criteria'][number], number: number) => {
    const grade = `Fill in the grade for criterion ${number}.`
    const range = `Enter a grade from 0 to ${max_points}.`
    const mark = z.number({ error: grade }).multipleOf(0.01, 'Use at most 2 decimals.').min(0, range).max(max_points, range)
    const comment = text(10_000)
    return z.object({
      points: strategy === 'accumulative' ? mark : strategy === 'errors' ? z.literal([0, 1], { error: grade }) : notAsked,
      level:
        strategy === 'rubric'
          ? z.literal(
              levels.map((one) => one.id),
              { error: grade },
            )
          : notAsked,
      comment: strategy === 'comments' ? comment.min(1, `Fill in the comment for criterion ${number}.`) : comment.nullish().transform((value) => value || null),
    })
  }
  const feedback = text(20_000)

  return z.object({
    answers: z.object(Object.fromEntries(criteria.map((criterion, index) => [criterion.id, answer(criterion, index + 1)]))),
    feedback:
      feedback_mode === 'required' ? feedback.min(1, 'Fill in the overall feedback.') : feedback.nullish().transform((value) => (feedback_mode === 'off' ? null : value || null)),
  })
}
export type Answer = { points: number | null; level: number | null; comment: string | null }

// ---- Who assesses whom

export const allocationSchema = z.object({
  /** The number of reviews is counted for each submission, or for each person who assesses. */
  per: z.enum(['submission', 'reviewer']),
  count: whole(1, 30),
  other_groups: z.boolean(),
  replace: z.boolean(),
  without_submission: z.boolean(),
  self: z.boolean(),
})
export type AllocationOptions = z.infer<typeof allocationSchema>
export const allocationDefaults: AllocationOptions = { per: 'submission', count: 3, other_groups: false, replace: false, without_submission: false, self: false }

export type AllocationResult = { added: number; missing: number }
/** What random allocation did, in words. */
export function allocationText({ added, missing }: AllocationResult): string {
  const did = added === 0 ? 'Nothing new was allocated.' : added === 1 ? '1 allocation added.' : `${added} allocations added.`
  return missing === 0 ? did : `${did} No one could be found for ${missing === 1 ? '1 review' : `${missing} reviews`}.`
}

// ---- What staff correct in the evaluation phase

/** Marks, not percent. Null: the calculated grade counts. The maximum is checked on the server. */
const marks = points.nullable()
export const gradeSchema = z.object({ points: marks, feedback: optional(20_000), publish: z.boolean() })
export const reviewSchema = z.object({ weight: whole(0, 16), points: marks, feedback: optional(20_000) })
