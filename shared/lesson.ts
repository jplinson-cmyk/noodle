import { z } from 'zod'
import { upload } from './files.ts'

/** The forms of a lesson and its pages, and the words that server and browser both use. */

export const pageTypes = {
  content: 'Content',
  true_false: 'True or false',
  choice: 'Multiple choice',
  short_answer: 'Short answer',
  numeric: 'Number',
  matching: 'Matching',
  essay: 'Essay',
  cluster: 'Cluster',
  end_of_cluster: 'End of cluster',
  end_of_branch: 'End of branch',
} as const
export type PageType = keyof typeof pageTypes
const typeKeys = Object.keys(pageTypes) as PageType[]

/** Never shown to students; they only steer. */
export const isSignpost = (type: PageType): boolean => ['cluster', 'end_of_cluster', 'end_of_branch'].includes(type)
export const isQuestion = (type: PageType): boolean => type !== 'content' && !isSignpost(type)

/**
 * One answer, button or pair of a page. More than 0 points means a right answer. A jump is one of `jumps` or the id of a page.
 * The first two rows of a matching page say what happens after a right and a wrong answer; the rest are the pairs.
 */
export type AnswerRow = { id: string; text: string; match: string; feedback: string; points: number; jump: string }

/** How many rows a type can have. A type that is missing has as many as blankRows() gives it. */
export const rowLimits: Partial<Record<PageType, readonly [least: number, most: number]>> = {
  content: [1, 10],
  choice: [2, 10],
  short_answer: [1, 10],
  numeric: [1, 10],
  matching: [4, 12],
}
const needsText = (type: PageType): boolean => ['content', 'true_false', 'choice', 'short_answer', 'numeric'].includes(type)

/** Where an answer can lead, besides the pages themselves. */
export const jumps = {
  this: 'This page',
  next: 'Next page',
  previous: 'Previous page',
  end: 'End of the lesson',
  unseen: 'A question not seen yet in this branch or cluster',
  random: 'Any question in this branch or cluster',
} as const
export const isJump = (jump: string): jump is keyof typeof jumps => Object.hasOwn(jumps, jump)

export const newRow = (row: Partial<AnswerRow> = {}): AnswerRow => ({
  // Only has to differ inside its page. crypto.randomUUID() is not there on a site without https.
  id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'),
  text: '',
  match: '',
  feedback: '',
  points: 0,
  jump: 'next',
  ...row,
})

/** The rows a new page starts with. branch: the content page an "End of branch" goes back to. */
export function blankRows(type: PageType, branch?: number): AnswerRow[] {
  switch (type) {
    case 'content':
      return [newRow({ text: 'Continue' })]
    case 'true_false':
      return [newRow({ text: 'True', points: 1 }), newRow({ text: 'False', jump: 'this' })]
    case 'choice':
      return [newRow({ points: 1 }), newRow({ jump: 'this' }), newRow({ jump: 'this' })]
    case 'matching':
      return [newRow({ id: 'right', points: 1 }), newRow({ id: 'wrong', jump: 'this' }), newRow(), newRow(), newRow()]
    case 'cluster':
      return [newRow({ jump: 'unseen' })]
    case 'end_of_cluster':
      return [newRow()]
    case 'end_of_branch':
      return [newRow({ jump: branch === undefined ? 'next' : String(branch) })]
    default:
      return [newRow({ points: 1 })]
  }
}

/** Rows left empty go, as long as enough others are filled in. */
export function withoutEmpty(type: PageType, rows: AnswerRow[]): AnswerRow[] {
  const least = rowLimits[type]?.[0]
  if (least === undefined || !needsText(type)) return rows
  const filled = rows.filter((row) => row.text.trim() || row.feedback.trim())
  return filled.length >= least ? filled : rows
}

export const isNumber = (text: string): boolean => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim())

/** "4.5", or "4:5" for anything from 4 to 5. */
function isNumberKey(key: string): boolean {
  const parts = key.split(':')
  return parts.length <= 2 && parts.every(isNumber) && (parts.length === 1 || Number(parts[0]) <= Number(parts[1]))
}

const atMost = (max: number) => `Use at most ${max} characters.`
const amount = (error: string) => z.number({ error }).multipleOf(0.01, 'Use at most two decimals.')
const id = z.number().int().positive()

const answerRow = z.object({
  id: z.string().regex(/^[a-z0-9]{1,20}$/i),
  text: z.string().trim().max(1000, atMost(1000)),
  match: z.string().trim().max(300, atMost(300)),
  feedback: z.string().trim().max(5000, atMost(5000)),
  points: amount('Enter the points.').min(0, 'Use 0 or more.').max(1000, 'Use at most 1000.'),
  jump: z.string().min(1, 'Choose where it leads.').max(20),
})

/** One page. That a jump leads to a page of this lesson only the server knows. */
export const pageForm = z
  .object({
    type: z.enum(typeKeys),
    title: z
      .string()
      .transform((title) => title.replace(/\s+/g, ' ').trim())
      .pipe(z.string().min(1, 'Type a title.').max(200, atMost(200))),
    body: z.string().max(200_000, atMost(200_000)).nullable(),
    in_menu: z.boolean(),
    allows_several: z.boolean(),
    answers: z.array(answerRow),
  })
  .superRefine(({ type, body, answers }, ctx) => {
    const wrong = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    const fixed = blankRows(type).length
    const [least, most] = rowLimits[type] ?? [fixed, fixed]

    if (isQuestion(type) && !body?.trim()) wrong(['body'], 'Type the question.')
    if (answers.length < least) wrong(['answers'], `Fill in at least ${least} ${least === 1 ? 'answer' : 'answers'}.`)
    else if (answers.length > most) wrong(['answers'], `Use at most ${most} answers.`)
    else if (new Set(answers.map((row) => row.id)).size < answers.length) wrong(['answers'], 'Two answers are the same row. Remove one of them.')
    else if (isQuestion(type) && type !== 'essay' && !answers.some((row) => row.points > 0))
      wrong(['answers'], 'Give at least one answer more than 0 points. That makes it the right one.')

    for (const [i, row] of answers.entries()) {
      if (type === 'matching' && i > 1) {
        if (!row.text) wrong(['answers', i, 'text'], 'Type the question.')
        if (!row.match) wrong(['answers', i, 'match'], 'Type what it belongs to.')
      } else if (needsText(type) && !row.text) {
        wrong(['answers', i, 'text'], type === 'content' ? 'Type the text of the button.' : 'Type the answer.')
      } else if (type === 'numeric' && !isNumberKey(row.text)) {
        wrong(['answers', i, 'text'], 'Type a number, or the lowest and the highest with a colon between, like 4.5:5.5.')
      }
    }
  })
export type PageForm = z.infer<typeof pageForm>

export const afterCorrect = {
  normal: 'Follow the jump of the answer',
  unseen: 'Show a question not seen yet',
  unanswered: 'Show a question not answered yet',
} as const
export const retakeGradings = { mean: 'Average of all attempts', highest: 'Highest attempt' } as const

const whole = (least: number, most: number) => {
  const error = `Use a whole number from ${least} to ${most}.`
  return z.number({ error }).int(error).min(least, error).max(most, error)
}

export const lessonSettings = z
  .object({
    shows_progress: z.boolean(),
    shows_score: z.boolean(),
    shows_menu: z.boolean(),
    menu_min_percent: whole(0, 100),
    default_feedback: z.boolean(),
    time_limit_minutes: whole(1, 10_080).nullable(),
    requires_password: z.boolean(),
    /** Empty keeps the one that is set. It never goes back to the browser. */
    password: z.string().max(100, atMost(100)),
    allows_review: z.boolean(),
    offers_retry: z.boolean(),
    /** 0: without limit. */
    max_tries: whole(0, 10),
    after_correct: z.enum(['normal', 'unseen', 'unanswered']),
    /** 0: all of them. */
    pages_to_show: whole(0, 100),
    is_practice: z.boolean(),
    custom_scoring: z.boolean(),
    allows_retakes: z.boolean(),
    retake_grading: z.enum(['mean', 'highest']),
    min_questions: whole(0, 100),
    max_points: amount('Enter the maximum grade.').positive('Use more than 0.').max(999_999, 'Use at most 999999.'),
    pass_points: amount('Enter a number.').min(0, 'Use 0 or more.').nullable(),
    next_activity_id: id.nullable(),
    media: upload.nullable(),
    removes_media: z.boolean(),
  })
  .refine(({ max_points, pass_points }) => pass_points === null || pass_points <= max_points, {
    path: ['pass_points'],
    message: 'The grade to pass cannot be more than the maximum.',
  })
export type LessonSettings = z.infer<typeof lessonSettings>

export const lessonDefaults: LessonSettings = {
  shows_progress: false,
  shows_score: false,
  shows_menu: false,
  menu_min_percent: 0,
  default_feedback: true,
  time_limit_minutes: null,
  requires_password: false,
  password: '',
  allows_review: false,
  offers_retry: false,
  max_tries: 1,
  after_correct: 'normal',
  pages_to_show: 0,
  is_practice: false,
  custom_scoring: true,
  allows_retakes: false,
  retake_grading: 'mean',
  min_questions: 0,
  max_points: 100,
  pass_points: null,
  next_activity_id: null,
  media: null,
  removes_media: false,
}

/** What a student sends: the id of a choice, a list of them, a text, or for each pair the number of the option. */
export const given = z.union([z.string().max(100_000), z.array(z.string().max(20)).max(10), z.record(z.string().max(20), z.number().int().nullable())])
export type Given = z.infer<typeof given>

/** The points of one essay. The most differs, so the server checks that. */
export const essayMark = z.object({
  points: amount('Enter the points.').min(0, 'Use 0 or more.'),
  feedback: z.string().max(20_000, atMost(20_000)).nullable(),
})

/** "62.50%", or a dash. */
export const showPercent = (value: number | null): string => (value === null ? '-' : `${value.toFixed(2)}%`)

/** "1h 5m": the two largest parts, or a dash. */
export function showSpan(seconds: number | null): string {
  if (seconds === null) return '-'
  const parts = [
    [Math.floor(seconds / 86_400), 'd'],
    [Math.floor(seconds / 3600) % 24, 'h'],
    [Math.floor(seconds / 60) % 60, 'm'],
    [Math.floor(seconds) % 60, 's'],
  ] as const
  return (
    parts
      .filter(([count]) => count > 0)
      .slice(0, 2)
      .map(([count, unit]) => count + unit)
      .join(' ') || '0s'
  )
}
