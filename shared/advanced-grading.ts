/** Rubrics and marking guides: the form a teacher writes, and the mark that follows from what a marker picked. */
import { z } from 'zod'
import { round } from './grades.ts'

export const GRADING_METHODS = {
  simple: 'Simple direct grading',
  guide: 'Marking guide',
  rubric: 'Rubric',
} as const

export type FormMethod = 'rubric' | 'guide'

/** What a new form starts with. Rubrics and guides each read the ones they know. */
export const FORM_OPTIONS = {
  preview: true,
  show_points: true,
  comments: false,
  show_comments: false,
  keep_minimum: false,
}

export type FormOptions = typeof FORM_OPTIONS

const id = z.number().int().positive().nullish()
const score = (most: number) => z.number('Enter a number.').multipleOf(0.01, 'Use at most 2 decimals.').min(0).max(most)
const text = (most: number) => z.string().trim().max(most)

const level = z.object({
  id,
  points: score(9999),
  body: text(2000).min(1, 'Enter a description.'),
})

const criterion = z.object({
  id,
  title: text(200).min(1, 'Enter a criterion.'),
  student_text: text(5000).nullish(),
  marker_text: text(5000).nullish(),
})

const form = z.object({
  name: text(200).min(1, 'Enter a name.'),
  description: text(10000).nullish(),
  /** Markers use the form only while it is ready. */
  status: z.enum(['draft', 'ready']),
  options: z.object({
    preview: z.boolean(),
    show_points: z.boolean(),
    comments: z.boolean(),
    show_comments: z.boolean(),
    keep_minimum: z.boolean(),
  }),
  /** Remarks a marker can insert, for guides. */
  comments: z.array(text(2000)).max(100),
})

const criteria = <T extends z.ZodType>(one: T) => z.array(one).min(1, 'Add at least one criterion.').max(50)

export const rubricSchema = form.extend({
  criteria: criteria(
    criterion.extend({
      levels: z
        .array(level)
        .min(2, 'A criterion needs at least two levels.')
        .max(20)
        .refine((levels) => new Set(levels.map((one) => one.points)).size === levels.length, 'Two levels of one criterion cannot have the same points.'),
    }),
  ),
})

export const guideSchema = form.extend({
  criteria: criteria(criterion.extend({ max_points: score(9999).positive('The maximum score must be more than 0.') })),
})

export type RubricData = z.infer<typeof rubricSchema>
export type GuideData = z.infer<typeof guideSchema>

/** What a marker picked for each criterion, by its id: a level of a rubric, or points of a guide. */
export const picksSchema = z.record(
  z.string().regex(/^\d+$/),
  z.object({
    level: z.number().int().nullish(),
    points: z.number().nullish(),
    comment: z.string().max(5000).nullish(),
  }),
)

export type Picks = z.infer<typeof picksSchema>

export type GradingLevel = { id: number; points: number; body: string }
export type GradingCriterion = {
  id: number
  title: string
  student_text: string | null
  marker_text: string | null
  max_points: number | null
  /** Lowest points first. */
  levels: GradingLevel[]
}
export type GradingForm = {
  id: number
  activity_id: number
  method: FormMethod
  status: 'draft' | 'ready'
  name: string
  description: string | null
  options: FormOptions
  criteria: GradingCriterion[]
  comments: string[]
}

export type PickedRow = {
  grading_criterion_id: number
  grading_level_id: number | null
  points: number
  comment: string | null
}

/**
 * Checks what the marker picked against the form and works out the mark on the assignment's own scale.
 * Without a mark there are errors, by criterion id.
 */
export function workOut(
  form: Pick<GradingForm, 'method' | 'options' | 'criteria'>,
  picks: Picks,
  max: number,
): { points: number; rows: PickedRow[]; errors: null } | { points: null; rows: null; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  const rows: PickedRow[] = []
  let earned = 0
  let lowest = 0
  let highest = 0

  for (const criterion of form.criteria) {
    const pick = picks[criterion.id]
    const most = criterion.max_points ?? 0
    let level: GradingLevel | undefined
    let points: number | null

    if (form.method === 'rubric') {
      const all = criterion.levels.map((one) => one.points)
      level = criterion.levels.find((one) => one.id === pick?.level)
      points = level?.points ?? null
      lowest += Math.min(...all)
      highest += Math.max(...all)
    } else {
      const typed = pick?.points ?? null
      points = typed !== null && typed >= 0 && typed <= most ? round(typed, 2) : null
      highest += most
    }

    if (points === null) {
      errors[criterion.id] = form.method === 'rubric' ? 'Choose a level.' : `Enter a score from 0 to ${most}.`
      continue
    }

    earned += points
    rows.push({
      grading_criterion_id: criterion.id,
      grading_level_id: level?.id ?? null,
      points,
      comment: pick?.comment?.trim() || null,
    })
  }

  if (Object.keys(errors).length > 0) return { points: null, rows: null, errors }

  // A rubric whose lowest levels are above 0 still starts at 0, unless the teacher chose to keep that minimum.
  const floor = form.method === 'rubric' && !form.options.keep_minimum ? lowest : 0

  return {
    points: highest > floor ? round((max * (earned - floor)) / (highest - floor), 2) : max,
    rows,
    errors: null,
  }
}
