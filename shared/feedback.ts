import { z } from 'zod'
import { isWebAddress } from './resources.ts'

/** The questions of a survey and the answers to them. The forms and the server read them with the same rules. */

export const itemTypes = {
  choice: 'Multiple choice',
  rated: 'Multiple choice (rated)',
  numeric: 'Numeric answer',
  short_text: 'Short text answer',
  long_text: 'Longer text answer',
  label: 'Text and media area',
  information: 'Information',
  page_break: 'Page break',
} as const
export type ItemType = keyof typeof itemTypes

/** The ones a person answers. */
export const isAsked = (type: string): boolean => ['choice', 'rated', 'numeric', 'short_text', 'long_text'].includes(type)

export const styles = { radio: 'One answer', checkbox: 'Several answers', dropdown: 'One answer from a dropdown list' } as const
export const informations = { date: 'Date of the response', course: 'Course', category: 'Course category' } as const

/** value: only for a rated one. */
export type Choice = { id: string; text: string; value: number | null }

/** One line of a survey. It has the fields of every type; those of another type keep what blankItem() gives them. */
export type Item = {
  id: number
  type: ItemType
  prompt: string
  label: string
  is_required: boolean
  style: keyof typeof styles
  horizontal: boolean
  choices: Choice[]
  min: number | null
  max: number | null
  max_length: number
  shows: keyof typeof informations
}

export const blankItem = (type: ItemType): Omit<Item, 'id'> => ({
  type,
  prompt: '',
  label: '',
  is_required: false,
  style: 'radio',
  horizontal: false,
  choices: [],
  min: null,
  max: null,
  max_length: 255,
  shows: 'course',
})

export const newChoice = (value: number): Choice => ({
  // Only has to differ inside its question. crypto.randomUUID() is not there on a site without https.
  id: Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
  text: '',
  value,
})

export const mostChoices = 30

const atMost = (max: number) => `Use at most ${max} characters.`
const text = z.string().trim().max(10_000, atMost(10_000))
const asked = { prompt: text.min(1, 'Write the question.'), label: z.string().trim().max(50, atMost(50)), is_required: z.boolean() }

const option = z.object({ id: z.string().regex(/^[a-z0-9]{1,20}$/i), text: z.string().trim().min(1, 'Write this option or remove it.').max(500, atMost(500)) })
const ratedOption = option.extend({ value: z.number({ error: 'Give this option a number.' }).min(-1000, 'Use -1000 or more.').max(1000, 'Use at most 1000.') })
const options = <Row extends typeof option | typeof ratedOption>(row: Row) =>
  z
    .array(row)
    .min(2, 'Add at least two options.')
    .max(mostChoices, `Use at most ${mostChoices} options.`)
    .superRefine((rows, ctx) => {
      if (new Set(rows.map(({ id }) => id)).size < rows.length) ctx.addIssue({ code: 'custom', message: 'Two options are the same row. Remove one of them.' })
      for (const [i, { text }] of rows.entries()) {
        if (text && rows.findIndex((other) => other.text === text) < i) ctx.addIssue({ code: 'custom', path: [i, 'text'], message: 'Two options have the same text.' })
      }
    })
const trillion = 1e12
const bound = z.number({ error: 'Enter a number.' }).min(-trillion, 'This number is too low.').max(trillion, 'This number is too high.').nullable()
const lengthError = 'Use a whole number from 1 to 255.'

/** One question or text, without a page break, which has nothing to fill in. What belongs to another type falls away. */
export const itemForm = z.discriminatedUnion('type', [
  z.object({ type: z.literal('choice'), ...asked, style: z.enum(['radio', 'checkbox', 'dropdown']), horizontal: z.boolean(), choices: options(option) }),
  z.object({ type: z.literal('rated'), ...asked, style: z.enum(['radio', 'dropdown']), horizontal: z.boolean(), choices: options(ratedOption) }),
  z
    .object({ type: z.literal('numeric'), ...asked, min: bound, max: bound })
    .refine(({ min, max }) => min === null || max === null || max >= min, { path: ['max'], error: 'The highest number cannot be below the lowest.' }),
  z.object({ type: z.literal('short_text'), ...asked, max_length: z.number({ error: lengthError }).int(lengthError).min(1, lengthError).max(255, lengthError) }),
  z.object({ type: z.literal('long_text'), ...asked }),
  z.object({ type: z.literal('label'), prompt: text.min(1, 'Write the text.') }),
  z.object({ type: z.literal('information'), prompt: text, shows: z.enum(['date', 'course', 'category']) }),
])
export type ItemForm = z.infer<typeof itemForm>

export const templateForm = z.object({
  title: z.string().trim().min(1, 'Enter a name.').max(200, atMost(200)),
  /** Only people who manage the site may share one with every course. */
  everywhere: z.boolean(),
})

export const feedbackSettings = z.object({
  is_anonymous: z.boolean(),
  allows_many: z.boolean(),
  notifies_staff: z.boolean(),
  numbers_questions: z.boolean(),
  shows_analysis: z.boolean(),
  completion_message: z.string().max(10_000, atMost(10_000)),
  /** Empty: back to the course. */
  next_url: z
    .string()
    .trim()
    .max(2048, atMost(2048))
    .refine((address) => address === '' || isWebAddress(address), 'Enter an address that starts with http:// or https://.'),
})
export type FeedbackSettings = z.infer<typeof feedbackSettings>

export const feedbackDefaults: FeedbackSettings = {
  is_anonymous: true,
  allows_many: false,
  notifies_staff: false,
  numbers_questions: true,
  shows_analysis: false,
  completion_message: '',
  next_url: '',
}

// ---- Answering

/** Split at each page break. Never an empty page, unless there is nothing at all. */
export function pagesOf<One extends { type: ItemType }>(items: One[]): One[][] {
  const pages: One[][] = [[]]
  for (const item of items) {
    if (item.type === 'page_break') pages.push([])
    else pages.at(-1)?.push(item)
  }
  const filled = pages.filter((page) => page.length > 0)
  return filled.length > 0 ? filled : [[]]
}

/** The number of each question by its id. Texts and page breaks have none. */
export const numbersOf = (items: Pick<Item, 'id' | 'type'>[]): Map<number, number> => new Map(items.filter(({ type }) => isAsked(type)).map(({ id }, i) => [id, i + 1]))

/** What a form sends for one question: text, the id of an option, or a list of those. */
export const given = z.union([z.string(), z.array(z.string())]).nullable()
export type Given = z.infer<typeof given>
/** By the id of the question. */
export const answers = z.record(z.string(), given)

/** What is stored: the ids of options, a number or a text. Null: left blank. */
export type Value = string[] | number | string | null

export const longestText = 20_000

function read({ type, style, choices, min, max, max_length }: Item, given: Given): { value: Value; wrong?: string } {
  if (type === 'choice' || type === 'rated') {
    const picked = new Set([given ?? []].flat().filter(Boolean))
    const value = choices.flatMap(({ id }) => (picked.has(id) ? id : []))
    if (value.length < picked.size || (value.length > 1 && style !== 'checkbox')) return { value, wrong: 'Choose one of the options.' }
    return { value: value.length > 0 ? value : null }
  }
  const text = typeof given === 'string' ? given.trim() : ''
  if (text === '') return { value: null }
  if (type === 'numeric') {
    const value = Number(text)
    if (!Number.isFinite(value)) return { value, wrong: 'Enter a number.' }
    if (min !== null && value < min) return { value, wrong: `That is under the lowest number, ${min}.` }
    if (max !== null && value > max) return { value, wrong: `That is over the limit of ${max}.` }
    return { value }
  }
  const most = type === 'short_text' ? max_length : longestText
  return text.length > most ? { value: text, wrong: atMost(most) } : { value: text }
}

/** The answers as they are stored, and what is wrong with them by field. */
export function readAnswers(items: Item[], given: z.infer<typeof answers>): { values: Map<number, Value>; errors: Record<string, string> } {
  const values = new Map<number, Value>()
  const errors: Record<string, string> = {}
  for (const item of items) {
    if (!isAsked(item.type)) continue
    const { value, wrong } = read(item, given[item.id] ?? null)
    const problem = wrong ?? (item.is_required && value === null ? 'Answer this question.' : null)
    if (problem) errors[`answers.${item.id}`] = problem
    values.set(item.id, value)
  }
  return { values, errors }
}

/** One page of the survey as a form. */
export const answerForm = (items: Item[]) =>
  z.object({ answers }).superRefine(({ answers }, ctx) => {
    for (const [field, message] of Object.entries(readAnswers(items, answers).errors)) ctx.addIssue({ code: 'custom', path: field.split('.'), message })
  })

/** An option as people see it. A rated one says what it is worth. */
export const choiceText = ({ text, value }: Choice): string => (value === null ? text : `(${value}) ${text}`)
