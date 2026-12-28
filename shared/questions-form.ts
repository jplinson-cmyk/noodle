import { z } from 'zod'
import { round } from './grades.ts'
import { isNumeric, type QuestionType } from './questions.ts'

/** The fields of the question editor for each type. What needs more than one field to judge stands in server/modules/questions/fields.ts. */

/** The shares of a mark an answer can be worth, in percent. */
const shares = [90, 80, 75, 70, 66.66667, 60, 50, 40, 33.33333, 30, 25, 20, 16.66667, 14.28571, 12.5, 11.11111, 10, 5]
export const grades = [100, ...shares, 0, ...shares.toReversed().map((share) => -share), -100]
export const penalties = [100, 50, 33.33333, 25, 20, 10, 0]
/** How many files an essay may take. -1: no limit. */
export const attachmentCounts = [0, 1, 2, 3, -1]
export const wordGroups = Array.from({ length: 20 }, (_, index) => index + 1)

/** Rows a list may have. */
export const mostRows = 50
const mostHints = 10

const upTo = (max: number) => z.string().max(max, `Use ${max} characters or fewer.`)
const line = upTo(1000)
const long = upTo(10_000)
const between = (min: number, max: number) => {
  const message = `Enter a number from ${min} to ${max}.`
  return z.number({ error: 'Enter a number.' }).min(min, message).max(max, message)
}
const whole = (min: number, max: number) => {
  const message = `Enter a whole number from ${min} to ${max}.`
  return z.number({ error: message }).int(message).min(min, message).max(max, message)
}
const trillion = 1e12
const billion = 1e9
const grade = z.number({ error: 'Choose a grade from the list.' }).refine((share) => grades.includes(share), 'Choose a grade from the list.')

const rowsOf = <Row extends z.ZodType>(row: Row) => z.array(row).max(mostRows, `Use ${mostRows} rows or fewer.`)
/** Every row says something else in this field. Empty ones do not count. */
const different = (field: string, message: string) => (rows: Record<string, unknown>[], check: z.RefinementCtx) => {
  const seen = new Set(['', undefined] as unknown[])
  const said = (row: Record<string, unknown>) => (typeof row[field] === 'string' ? row[field].trim() : row[field])
  for (const [index, row] of rows.entries()) {
    if (said(row) !== '' && seen.has(said(row))) check.addIssue({ code: 'custom', path: [index, field], message })
    seen.add(said(row))
  }
}

export const twoDecimals = (value: number): boolean => round(value, 2) === value
const mark = z.number({ error: 'Enter a number.' }).max(999_999.99, 'Enter 999999.99 or less.').refine(twoDecimals, 'Use at most 2 decimals.')

const everyType = {
  name: z.string().trim().min(1, 'Give the question a name. Only staff see it.').max(255, 'Use 255 characters or fewer.'),
  text: upTo(50_000).refine((text) => text.trim() !== '', 'Write the question.'),
  default_mark: mark.positive('The mark must be more than 0.'),
  general_feedback: long,
}
/** For questions a computer marks. */
const scored = {
  ...everyType,
  penalty: between(0, 100),
  hints: z.array(z.object({ text: line, clear: z.boolean(), count: z.boolean() })).max(mostHints, `Use ${mostHints} hints or fewer.`),
}
/** For questions whose answer has several parts. */
const inParts = { ...scored, combined: z.object({ correct: line, partial: line, incorrect: line }), show_count: z.boolean() }

const choice = {
  ...inParts,
  shuffle: z.boolean(),
  all_or_nothing: z.boolean(),
  numbering: z.enum(['abc', 'ABCD', '123', 'none']),
  instructions: z.boolean(),
  choices: rowsOf(z.object({ id: z.string().regex(/^[a-z0-9]{1,20}$/i), text: line, fraction: grade, feedback: line })).superRefine(
    different('id', 'Two choices have the same id.'),
  ),
}
const answer = z.object({ text: upTo(255), fraction: grade, feedback: line, tolerance: between(0, trillion) })
const isNumber = ({ text }: { text: string }) => text.trim() === '' || (isNumeric(text) && Math.abs(Number(text)) <= trillion)
const wildcard = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/i),
    min: between(-billion, billion),
    max: between(-billion, billion),
    decimals: whole(0, 4),
  })
  .refine(({ min, max }) => max >= min, { path: ['max'], message: 'The highest value cannot be below the lowest.' })

export const questionForm = z.discriminatedUnion('type', [
  z.object({ type: z.literal('single_choice'), ...choice }),
  z.object({ type: z.literal('multiple_choice'), ...choice }),
  z.object({ type: z.literal('true_false'), ...scored, right: z.enum(['true', 'false']), feedback_true: line, feedback_false: line }),
  z.object({ type: z.literal('short_answer'), ...scored, case_sensitive: z.boolean(), answers: rowsOf(answer) }),
  z.object({
    type: z.literal('numeric'),
    ...scored,
    answers: rowsOf(answer.refine(isNumber, { path: ['text'], message: 'Enter a number.' })),
    unit_mode: z.enum(['none', 'optional', 'required']),
    unit_input: z.enum(['text', 'select']),
    unit_penalty: between(0, 1),
    units: rowsOf(z.object({ name: upTo(30), multiplier: between(-trillion, trillion).refine((value) => value !== 0, 'Enter a number other than 0.') })).superRefine(
      different('name', 'Two units have the same name.'),
    ),
  }),
  z.object({
    type: z.literal('calculated'),
    ...scored,
    answers: rowsOf(answer),
    decimals: whole(0, 8),
    wildcards: rowsOf(wildcard).superRefine(different('name', 'Two numbers have the same name.')),
  }),
  z.object({ type: z.literal('cloze'), ...scored }),
  z.object({
    type: z.literal('matching'),
    ...inParts,
    shuffle: z.boolean(),
    pairs: rowsOf(
      z
        .object({ stem: line, answer: line })
        .refine(({ stem, answer }) => stem.trim() === '' || answer.trim() !== '', { path: ['answer'], message: 'Write the answer that belongs to this item.' }),
    ),
  }),
  z.object({ type: z.literal('gap_select'), ...inParts, shuffle: z.boolean(), words: rowsOf(z.object({ text: line, group: whole(1, wordGroups.length) })) }),
  z.object({ type: z.literal('ordering'), ...inParts, items: rowsOf(z.object({ text: line })).superRefine(different('text', 'Two items have the same text.')) }),
  z.object({
    type: z.literal('essay'),
    ...everyType,
    format: z.enum(['editor', 'editor_files', 'plain', 'monospaced', 'none']),
    required: z.boolean(),
    lines: whole(5, 40),
    template: long,
    grader_info: long,
    attachments: z.number().refine((count) => attachmentCounts.includes(count), 'Choose a number from the list.'),
    attachments_required: whole(0, 3),
    file_types: upTo(200).regex(/^[a-z0-9., ]*$/i, 'Write types such as pdf, docx, png.'),
    max_file_mb: whole(1, 1000).nullable(),
  }),
  z.object({ type: z.literal('description'), ...everyType, default_mark: z.number() }),
])
export type QuestionForm = z.infer<typeof questionForm>
export type FormOf<Type extends QuestionType> = Extract<QuestionForm, { type: Type }>

/** Everything the editor sends, besides which question it is. */
export const statuses = ['ready', 'draft'] as const
export const questionInput = z.object({
  category_id: z.number({ error: 'Choose a category.' }),
  id_number: upTo(100).trim(),
  /** Separated by commas. */
  tags: line,
  status: z.enum(statuses),
  form: questionForm,
})
export type QuestionInput = z.infer<typeof questionInput>

// ---- Empty rows and forms

/** Small letters and digits. Not a secret, so it needs no more than to be the only one in its question. */
export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => (byte % 36).toString(36)).join('')

const empty = {
  choices: () => ({ id: newId(), text: '', fraction: 0, feedback: '' }),
  answers: () => ({ text: '', fraction: 100, feedback: '', tolerance: 0 }),
  units: () => ({ name: '', multiplier: 1 }),
  pairs: () => ({ stem: '', answer: '' }),
  words: () => ({ text: '', group: 1 }),
  items: () => ({ text: '' }),
  hints: () => ({ text: '', clear: false, count: false }),
}
export type RowList = keyof typeof empty
export const emptyRows = <List extends RowList>(list: List, count: number) => Array.from({ length: count }, () => empty[list]() as ReturnType<(typeof empty)[List]>)

export const emptyWildcard = (name: string) => ({ name, min: 1, max: 10, decimals: 0 })
export const mostOf = (list: RowList): number => (list === 'hints' ? mostHints : mostRows)

export function blankForm(type: QuestionType): QuestionForm {
  const every = { name: '', text: '', default_mark: type === 'description' ? 0 : 1, general_feedback: '' }
  const scored = { ...every, penalty: 33.33333, hints: [] }
  const inParts = {
    ...scored,
    combined: { correct: 'Your answer is right.', partial: 'Your answer is partly right.', incorrect: 'Your answer is not right.' },
    show_count: false,
  }
  switch (type) {
    case 'single_choice':
    case 'multiple_choice':
      return { type, ...inParts, shuffle: true, all_or_nothing: false, numbering: 'abc', instructions: true, choices: emptyRows('choices', 5) }
    case 'true_false':
      return { type, ...scored, right: 'true', feedback_true: '', feedback_false: '' }
    case 'short_answer':
      return { type, ...scored, case_sensitive: false, answers: emptyRows('answers', 3) }
    case 'numeric':
      return { type, ...scored, answers: emptyRows('answers', 3), unit_mode: 'none', unit_input: 'text', unit_penalty: 0.1, units: emptyRows('units', 2) }
    case 'calculated':
      return { type, ...scored, answers: emptyRows('answers', 1), decimals: 2, wildcards: [] }
    case 'matching':
      return { type, ...inParts, shuffle: true, pairs: emptyRows('pairs', 3) }
    case 'gap_select':
      return { type, ...inParts, shuffle: true, words: emptyRows('words', 5) }
    case 'ordering':
      return { type, ...inParts, items: emptyRows('items', 3) }
    case 'cloze':
      return { type, ...scored }
    case 'essay':
      return {
        type,
        ...every,
        format: 'editor',
        required: true,
        lines: 10,
        template: '',
        grader_info: '',
        attachments: 0,
        attachments_required: 0,
        file_types: '',
        max_file_mb: null,
      }
    case 'description':
      return { type, ...every }
  }
}

/** The names used as {name} in these texts. */
export const wildcardsIn = (...texts: string[]): string[] => [...new Set([...texts.join(' ').matchAll(/\{([a-z][a-z0-9_]*)\}/gi)].map((found) => found[1] as string))]
