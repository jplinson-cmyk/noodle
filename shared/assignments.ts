/** What server and browser both know about assignments. */
import { z } from 'zod'
import { GRADING_METHODS, picksSchema } from './advanced-grading.ts'
import { uploads } from './files.ts'

/** The marking workflow, in order. A student sees nothing before "released". */
export const WORKFLOW = {
  not_marked: 'Not marked',
  in_marking: 'In marking',
  marking_completed: 'Marking completed',
  in_review: 'In review',
  ready_for_release: 'Ready for release',
  released: 'Released',
} as const
export type WorkflowState = keyof typeof WORKFLOW
export const workflowStates = Object.keys(WORKFLOW) as [WorkflowState, ...WorkflowState[]]

/** Assistants mark; reviewing and releasing belong to people who may release marks. */
export const statesFor = (mayRelease: boolean): WorkflowState[] => (mayRelease ? workflowStates : workflowStates.slice(0, 3))

/** What staff have to do with the work of one student. draft: something was saved and not sent. */
export const STATUSES = {
  not_submitted: 'Not submitted',
  draft: 'Draft (not submitted)',
  to_mark: 'Submitted for grading',
  returned: 'Returned',
  marked: 'Graded',
} as const
export type RowStatus = keyof typeof STATUSES

/** Which students the list shows and the arrows of the grader go through. */
export const FILTERS = {
  all: 'Everyone',
  not_submitted: 'Not submitted',
  draft: 'Draft (not submitted)',
  submitted: 'Submitted',
  to_mark: 'Needs grading',
  mine: 'Needs grading by me',
  extended: 'Has an extension',
  returned: 'Returned',
  marked: 'Graded',
} as const
export type Filter = keyof typeof FILTERS
export const filterSchema = z.enum(Object.keys(FILTERS) as [Filter, ...Filter[]])

export const sortColumns = ['name', 'status', 'received', 'modified', 'grade'] as const

const text = z.string().max(50000, 'This text is too long.')
export const commentText = z.string().trim().min(1, 'Write a comment.').max(5000, 'A comment can have up to 5000 characters.')
/** What somebody hands in. */
export const bodyText = z.string().max(200_000, 'This text is too long.').nullable()

/** What a marker fills in for one student. */
export const markFields = z.object({
  points: z.number().nullable(),
  feedback: text,
  uploads: uploads(5),
  picks: picksSchema,
  /** Only with the marking workflow. */
  state: z.enum(workflowStates).nullable(),
  /** Undefined leaves the marker as it is. */
  markerId: z.number().int().positive().nullable().optional(),
  /** False: this mark is for one member of the group alone. */
  wholeGroup: z.boolean(),
})
/** Back to the student for another try, with a new deadline if needed. */
export const returnFields = z.object({ note: text.trim().min(1, 'Say what the student should change.'), until: z.string().nullable() })

const amount = (least: number, most: number) => {
  const message = `Enter a whole number from ${least} to ${most}.`
  return z.number({ error: message }).int(message).min(least, message).max(most, message)
}
const points = (message: string) => z.number({ error: message }).multipleOf(0.01, 'Use at most 2 decimals.')

/** The assignment's own part of the activity form. */
export const assignmentSettings = z
  .object({
    /** New files for students, and the ids of files to take away. */
    extra_files: uploads(10),
    remove_files: z.array(z.number().int()),
    accepts_text: z.boolean(),
    accepts_files: z.boolean(),
    max_files: amount(1, 20),
    max_file_mb: amount(1, 1000).nullable(),
    word_limit: amount(1, 100_000).nullable(),
    file_types: z
      .string()
      .max(200)
      .regex(/^[a-z0-9., ]*$/i, 'Use letters, numbers, commas and dots, such as "pdf, docx".'),
    feedback_comments: z.boolean(),
    feedback_files: z.boolean(),
    offline_worksheet: z.boolean(),
    require_submit: z.boolean(),
    require_statement: z.boolean(),
    reopen: z.enum(['manual', 'until_pass']),
    max_attempts: amount(1, 30).nullable(),
    team_submission: z.boolean(),
    team_require_group: z.boolean(),
    team_all_submit: z.boolean(),
    notify_graders: z.boolean(),
    notify_late: z.boolean(),
    notify_students: z.boolean(),
    remind_at: z.string().nullable(),
    grade_type: z.enum(['value', 'scale', 'none']),
    scale_id: z.number().int().nullable(),
    max_points: points('Enter the maximum grade.').positive('The maximum grade must be more than 0.').max(999_999),
    pass_points: points('Enter a number.').min(0).nullable(),
    category_id: z.number().int().nullable(),
    grading_method: z.enum(Object.keys(GRADING_METHODS) as [keyof typeof GRADING_METHODS, ...(keyof typeof GRADING_METHODS)[]]),
    blind: z.boolean(),
    workflow: z.boolean(),
    allocation: z.boolean(),
    hide_grader: z.boolean(),
  })
  .superRefine((settings, ctx) => {
    const wrong = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    if (settings.grade_type === 'scale' && settings.scale_id === null) wrong('scale_id', 'Choose a scale.')
    if (settings.grade_type === 'value' && (settings.pass_points ?? 0) > settings.max_points) wrong('pass_points', 'The grade to pass cannot be more than the maximum grade.')
  })
export type AssignmentSettings = z.infer<typeof assignmentSettings>

export const assignmentDefaults: AssignmentSettings = {
  extra_files: [],
  remove_files: [],
  accepts_text: false,
  accepts_files: true,
  max_files: 5,
  max_file_mb: null,
  word_limit: null,
  file_types: '',
  feedback_comments: true,
  feedback_files: false,
  offline_worksheet: false,
  require_submit: true,
  require_statement: false,
  reopen: 'manual',
  max_attempts: null,
  team_submission: false,
  team_require_group: false,
  team_all_submit: false,
  notify_graders: false,
  notify_late: false,
  notify_students: true,
  remind_at: null,
  grade_type: 'value',
  scale_id: null,
  max_points: 100,
  pass_points: null,
  category_id: null,
  grading_method: 'simple',
  blind: false,
  workflow: false,
  allocation: false,
  hide_grader: false,
}

/** Changing one of these after there is work would expose names or mix up whose work it is. */
export const fixedOnceUsed = ['blind', 'workflow', 'team_submission'] as const

/** The dates of an override. Empty ones follow the assignment. */
export const overrideDates = z.object({
  opens_at: z.string().nullable(),
  due_at: z.string().nullable(),
  closes_at: z.string().nullable(),
  max_attempts: amount(1, 30).nullable(),
})

/** ['pdf', 'docx'] of 'PDF, .docx' */
export const extensions = (typed: string | null): string[] => [
  ...new Set(
    (typed ?? '')
      .toLowerCase()
      .split(/[\s,.]+/)
      .filter(Boolean),
  ),
]

export const wordsIn = (body: string): number => body.match(/\S+/g)?.length ?? 0

const units: [name: string, seconds: number][] = [
  ['year', 365 * 86400],
  ['month', 30 * 86400],
  ['week', 7 * 86400],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
]

/** "2 days 3 hours": the two biggest parts, months and years to the nearest day. */
export function span(from: Date | string, to: Date | string): string {
  let left = Math.floor(Math.abs(new Date(to).getTime() - new Date(from).getTime()) / 1000)
  const parts: string[] = []
  for (const [name, seconds] of units) {
    const count = Math.floor(left / seconds)
    left -= count * seconds
    if (count > 0 && parts.length < 2) parts.push(`${count} ${name}${count === 1 ? '' : 's'}`)
  }
  return parts.join(' ') || '0 seconds'
}

/** The line "Time remaining", or null without a deadline. */
export function timeRemaining(deadline: Date | string | null, sentAt: Date | string | null, now = new Date()): { text: string; tone: 'danger' | 'success' | 'neutral' } | null {
  if (deadline === null) return null
  const due = new Date(deadline)
  if (sentAt !== null) {
    const late = new Date(sentAt) > due
    return { text: `Submitted ${span(sentAt, due)} ${late ? 'late' : 'early'}`, tone: late ? 'danger' : 'success' }
  }
  return due <= now ? { text: `Overdue by ${span(due, now)}`, tone: 'danger' } : { text: `${span(now, due)} remaining`, tone: 'neutral' }
}

/** A mark for this item alone, without the display setting of the gradebook: "85.00 / 100.00", or the word of a scale. */
export const gradeText = (item: { type: string; max_points: number; words: string[] | null }, points: number): string =>
  item.type === 'scale' ? (item.words?.[Math.trunc(points) - 1] ?? '') : `${points.toFixed(2)} / ${item.max_points.toFixed(2)}`
