import { z } from 'zod'
import { round } from './grades.ts'
import { behaviourKeys, type Question, type Response, type Review } from './questions.ts'

/** What server and browser both know about a quiz: its settings, its words, and what an attempt looks like in the browser. */

export type AttemptStatus = 'in_progress' | 'submitted' | 'graded' | 'abandoned'

export const gradingMethods = { highest: 'Highest grade', average: 'Average grade', first: 'First attempt', latest: 'Last attempt' }
export type GradingMethod = keyof typeof gradingMethods

// ---- The review grid

export const reviewTimes = {
  during: 'During the attempt',
  immediately: 'Immediately after the attempt',
  open: 'Later, while the quiz is still open',
  closed: 'After the quiz is closed',
}
export type ReviewTime = keyof typeof reviewTimes
export const reviewParts = {
  attempt: ['The attempt', "The questions and the student's own answers."],
  correct: ['Whether correct', 'Which answers are right, partly right or wrong.'],
  marks: ['Marks', 'Marks for each question and the grade.'],
  specific: ['Specific feedback', 'The feedback that belongs to the answer the student gave.'],
  general: ['General feedback', 'The feedback everyone gets for a question.'],
  answer: ['Right answer', 'The right answer to each question.'],
  overall: ['Overall feedback', 'The message for the grade as a whole.'],
} as const
export type ReviewPart = keyof typeof reviewParts
/** Without the attempt itself there is nothing to attach these to. */
export const partsOfAttempt = ['correct', 'specific', 'general', 'answer'] as const satisfies ReviewPart[]
export type Shown = Record<ReviewPart, boolean>
export type ReviewGrid = Record<ReviewTime, Shown>

const everyPart = (shown: boolean) => Object.fromEntries(Object.keys(reviewParts).map((part) => [part, shown])) as Shown
/** Nothing during the attempt, everything afterwards. */
export const reviewDefaults: ReviewGrid = { during: everyPart(false), immediately: everyPart(true), open: everyPart(true), closed: everyPart(true) }
export const nothingShown = everyPart(false)
export const everythingShown = everyPart(true)

// ---- The settings form

/** Seconds in each unit a teacher can choose. */
export const units = { minutes: 60, hours: 3600, days: 86_400 }
export type Unit = keyof typeof units

/** The longest time limit the column holds, in minutes. */
export const longestLimit = 30_000
/** The longest grace period or wait, in seconds: the columns hold 32 bits. */
const longestWait = 20_000 * units.days
export const mostBands = 50

const parts = z.object(Object.fromEntries(Object.keys(reviewParts).map((part) => [part, z.boolean().default(false)])) as Record<ReviewPart, z.ZodDefault<z.ZodBoolean>>)
const unit = z.enum(['minutes', 'hours', 'days'])
const amount = z
  .number({ error: 'Enter a whole number.' })
  .int('Enter a whole number.')
  .min(1, 'Enter 1 or more, or leave it blank.')
  .max(longestLimit, `Enter ${longestLimit} or less.`)
  .nullable()
const decimals = z.number({ error: 'Choose a number.' }).int().min(0).max(5)
const twoDecimals = (value: number | null) => value === null || round(value, 2) === value

export const quizSettings = z
  .object({
    time_limit: amount,
    time_limit_unit: unit,
    time_expiry_action: z.enum(['submit', 'grace', 'abandon']),
    grace: amount,
    grace_unit: unit,
    max_attempts: z.number().int().min(1, 'Enter a number from 1 to 100.').max(100, 'Enter a number from 1 to 100.').nullable(),
    grading_method: z.enum(['highest', 'average', 'first', 'latest']),
    max_points: z
      .number({ error: 'Enter the maximum grade.' })
      .positive('The maximum grade must be more than 0.')
      .max(999_999, 'Enter 999999 or less.')
      .refine(twoDecimals, 'Use at most 2 decimals.'),
    pass_points: z.number().min(0, 'Enter 0 or more.').refine(twoDecimals, 'Use at most 2 decimals.').nullable(),
    questions_per_page: z.number().int().min(0).max(50),
    navigation: z.enum(['free', 'sequential']),
    shuffle_within: z.boolean(),
    behaviour: z.enum(behaviourKeys),
    builds_on_last: z.boolean(),
    review: z.object({ during: parts, immediately: parts, open: parts, closed: parts }),
    show_user_picture: z.enum(['none', 'small', 'large']),
    decimals_grade: decimals,
    decimals_marks: decimals.nullable(),
    password: z.string().max(72, 'Use at most 72 characters.'),
    remove_password: z.boolean(),
    /** Only read by the form. Nothing is done with what comes back. */
    has_password: z.boolean(),
    delay_first: amount,
    delay_first_unit: unit,
    delay_later: amount,
    delay_later_unit: unit,
    /** From the highest band down. A bound belongs to the text above it; the lowest band always ends at 0%. */
    band_texts: z.array(z.string().max(5000, 'Use at most 5000 characters.')).max(mostBands),
    band_bounds: z.array(z.string().regex(/^(\d+(\.\d+)?\s*%?)?$/, 'Enter a percentage, such as 50%, or a grade, such as 5.')).max(mostBands),
  })
  .superRefine((settings, check) => {
    const wrong = (path: (string | number)[], message: string) => check.addIssue({ code: 'custom', path, message })
    if ((secondsIn(settings, 'time_limit') ?? 0) > longestLimit * 60) wrong(['time_limit'], `Use ${Math.floor((longestLimit * 60) / units.days)} days or less.`)
    for (const field of ['grace', 'delay_first', 'delay_later'] as const) {
      if ((secondsIn(settings, field) ?? 0) > longestWait) wrong([field], `Use ${longestWait / units.days} days or less.`)
    }
    if (settings.time_expiry_action === 'grace' && settings.grace === null) wrong(['grace'], 'Enter how long the grace period is.')
    if (settings.pass_points !== null && settings.pass_points > settings.max_points) wrong(['pass_points'], 'The grade to pass cannot be more than the maximum grade.')
    const { wrong: row } = bandsOf(settings)
    if (row !== null) wrong(['band_bounds', row], 'Enter a boundary between 0% and the one above it.')
  })
export type QuizSettings = z.infer<typeof quizSettings>

export const quizDefaults: QuizSettings = {
  time_limit: null,
  time_limit_unit: 'minutes',
  time_expiry_action: 'submit',
  grace: 1,
  grace_unit: 'days',
  max_attempts: null,
  grading_method: 'highest',
  max_points: 100,
  pass_points: null,
  questions_per_page: 1,
  navigation: 'free',
  shuffle_within: false,
  behaviour: 'deferred',
  builds_on_last: false,
  review: reviewDefaults,
  show_user_picture: 'none',
  decimals_grade: 2,
  decimals_marks: null,
  password: '',
  remove_password: false,
  has_password: false,
  delay_first: null,
  delay_first_unit: 'hours',
  delay_later: null,
  delay_later_unit: 'hours',
  band_texts: ['', '', '', '', ''],
  band_bounds: ['', '', '', ''],
}

type Duration = 'time_limit' | 'grace' | 'delay_first' | 'delay_later'

/** "90 minutes" and "2 days" are kept as seconds. */
export function secondsIn(settings: Pick<QuizSettings, Duration | `${Duration}_unit`>, field: Duration): number | null {
  const count = settings[field]
  return count === null ? null : count * units[settings[`${field}_unit`]]
}

/** In the biggest unit that fits exactly. */
export function inUnits(seconds: number): [number, Unit] {
  const unit = (['days', 'hours'] as const).find((one) => seconds % units[one] === 0) ?? 'minutes'
  return [Math.trunc(seconds / units[unit]), unit]
}

/** The overall feedback as it is stored, the highest band first. Empty rows at the end do not count. wrong: the first row whose boundary makes no sense. */
export function bandsOf({ band_texts: texts, band_bounds: bounds, max_points: max }: Pick<QuizSettings, 'band_texts' | 'band_bounds' | 'max_points'>) {
  const last = texts.findLastIndex((text) => text.trim() !== '')
  const bands: { min_percent: number; text: string }[] = []
  for (let row = 0, above = 100; row <= last; row++) {
    const bound = (bounds[row] ?? '').trim()
    const percent = row === last ? 0 : bound.endsWith('%') ? Number.parseFloat(bound) : bound === '' ? Number.NaN : (Number(bound) / max) * 100
    if (row < last && !(percent > 0 && percent < above)) return { bands, wrong: row }
    above = round(percent, 2)
    bands.push({ min_percent: above, text: texts[row] ?? '' })
  }
  return { bands, wrong: null }
}

/** The overall feedback for a grade. share: 0 to 1. Null when no band is written for it. */
export const bandFor = <Band extends { min_percent: number; text: string }>(bands: Band[], share: number | null): string | null =>
  share === null ? null : (bands.find((band) => round(share * 100, 2) >= band.min_percent)?.text.trim() ?? '') || null

// ---- Words

/** What this person may know about a question. */
export type QuestionState = 'information' | 'unanswered' | 'hint' | 'needs_marking' | 'correct' | 'partial' | 'incorrect' | 'answered'

export function stateLabel(state: QuestionState, open: boolean): string {
  return {
    information: 'Information',
    unanswered: open ? 'Not yet answered' : 'Not answered',
    hint: 'Try again',
    needs_marking: open ? 'Answer saved' : 'Requires grading',
    correct: 'Correct',
    partial: 'Partially correct',
    incorrect: 'Incorrect',
    answered: open ? 'Answer saved' : 'Complete',
  }[state]
}

/** Question numbers in the order shown. Text between questions gets an "i", as it is no question. */
export function numbersOf(types: string[]): string[] {
  let number = 0
  return types.map((type) => (type === 'description' ? 'i' : String(++number)))
}

export const count = (number: number, one: string, many = `${one}s`): string => `${number} ${number === 1 ? one : many}`

/** "1 hour 5 minutes": the biggest unit and the one after it. */
export function duration(seconds: number): string {
  const sizes = [
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ] as const
  let rest = Math.max(0, Math.round(seconds))
  const words: string[] = []
  for (const [name, size] of sizes) {
    const number = Math.floor(rest / size)
    if (number === 0) {
      if (words.length > 0) break
      continue
    }
    words.push(count(number, name))
    rest %= size
    if (words.length === 2) break
  }
  return words.join(' ') || '0 seconds'
}

/** The seconds between two moments, or null while the second is not there. */
export const secondsBetween = (from: Date | string, to: Date | string | null): number | null => (to === null ? null : (new Date(to).getTime() - new Date(from).getTime()) / 1000)

/** 12.50 with two decimals, 7.0 with one: marks of one quiz always have the same number of decimals. */
export const points = (value: number, decimals: number): string => round(value, decimals).toFixed(decimals)

/** A mark as a person types it: "2.50" and "2.5" are the same mark. */
export const typedMark = (value: number | null): string => (value === null ? '' : String(round(value, 2)))

// ---- Taking a quiz

export const countdownSeconds = units.days

/** One question of the box "Quiz navigation". page: the screen it stands on, from 1. */
export type PanelItem = { id: number; number: string; page: number; heading: string | null; state: QuestionState; flagged: boolean }

/** One question as the browser gets it while the attempt is open. The right answers are never in it. */
export type OpenAnswer = PanelItem & {
  question: Question
  response: Response | null
  /** Stands for the saved answer. A window that saves with an old one is told that another window was faster. */
  stamp: string
  max_points: number
  /** What it earned so far, once it was checked and marks may be seen. */
  points: number | null
  canCheck: boolean
  /** Of a question with hints that is open again. */
  triesLeft: number | null
  /** What the last check told about an answer that can still change. */
  checked: { feedback: string[] } | null
  hint: { feedback: string[]; text: string; right: number | null; triesLeft: number } | null
  /** It can no longer change: the answer with what may be seen of it. */
  review: Review | null
}

/** Where a student goes when an attempt is over, and why. */
export type Over = { where: 'over'; message: string; to: string }

/** What somebody typed as a mark. Empty goes back to the automatic one. */
export const markInput = z.object({ points: z.string().trim().max(20), comment: z.string().max(10_000, 'Use at most 10000 characters.') })
export type MarkInput = z.infer<typeof markInput>

/** What is wrong with a typed mark, or null. required: an essay has no automatic mark to go back to. */
export function markProblem(text: string, max: number, required: boolean): string | null {
  const value = text.trim()
  if (value === '') return required ? 'Enter a mark.' : null
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(value)) return 'Enter a number.'
  if (!twoDecimals(Number(value))) return 'Use at most 2 decimals.'
  if (Number(value) < 0) return 'The mark cannot be below 0.'
  return Number(value) > max ? `The mark cannot be above ${max}.` : null
}

// ---- Overrides

const localTime = z.string().nullable()
export const overrideInput = z.object({
  /** The student or the group. It does not change afterwards. */
  who: z.number().nullable(),
  opens_at: localTime,
  due_at: localTime,
  closes_at: localTime,
  /** Null: as the quiz. 0: no limit. */
  minutes: z.number({ error: 'Enter a whole number.' }).int('Enter a whole number.').min(0, 'Enter 0 or more.').max(longestLimit, `Enter ${longestLimit} or less.`).nullable(),
  attempts: z.number({ error: 'Enter a whole number.' }).int('Enter a whole number.').min(0, 'Enter 0 or more.').max(100, 'Enter 100 or less.').nullable(),
  password: z.string().max(72, 'Use at most 72 characters.'),
  drop_password: z.boolean(),
})
export type OverrideInput = z.infer<typeof overrideInput>

// ---- Reports

export const attemptWho = {
  with: 'Enrolled students who attempted the quiz',
  without: 'Enrolled students who have not attempted the quiz',
  either: 'Enrolled students, with or without an attempt',
  all: 'Everyone who attempted the quiz',
}
export type AttemptWho = keyof typeof attemptWho
export const attemptStates = { finished: 'Finished', in_progress: 'In progress', overdue: 'Overdue', abandoned: 'Never submitted' }
export type AttemptState = keyof typeof attemptStates

export function attemptState({ status, expires_at }: { status: string; expires_at: Date | string | null }, now = new Date()): AttemptState {
  if (status === 'abandoned') return 'abandoned'
  if (status !== 'in_progress') return 'finished'
  return expires_at !== null && new Date(expires_at) <= now ? 'overdue' : 'in_progress'
}

export const listSizes = [10, 30, 50, 100]
export const attemptSorts = ['name', 'email', 'started', 'completed', 'grade'] as const
export type AttemptSort = (typeof attemptSorts)[number]

/** Which attempts a list has. Unknown words from an address fall back to the usual. */
export const attemptFilter = z.object({
  who: z.enum(['with', 'without', 'either', 'all']).default('with'),
  state: z.enum(['', 'finished', 'in_progress', 'overdue', 'abandoned']).default(''),
  /** At most one attempt of each student: the one their grade comes from. */
  counted: z.boolean().default(false),
  first: z.string().max(1).default(''),
  last: z.string().max(1).default(''),
  group: z.number().int().nullable().default(null),
  sort: z.enum(attemptSorts).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
})
export type AttemptFilter = z.infer<typeof attemptFilter>

export const responseParts = { text: 'Question', response: 'Response', right: 'Right answer' }
export type ResponsePart = keyof typeof responseParts

export const statisticsSets = { highest: 'Highest graded attempt', all: 'All attempts', first: 'First attempt', last: 'Last attempt' }
export type StatisticsSet = keyof typeof statisticsSets

export const manualSizes = [10, 20, 50, 100]
export const manualChoices = { waiting: 'Those that need a mark', marked: 'Those graded by a person', all: 'All attempts' }
export type ManualChoice = keyof typeof manualChoices
