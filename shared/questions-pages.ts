import { z } from 'zod'
import { upload } from './files.ts'
import { behaviourKeys, choosableTypes } from './questions.ts'
import { statuses, twoDecimals } from './questions-form.ts'

/** What the pages of the question bank, of the contents of a quiz and of marking send, checked by browser and server. */

const upTo = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`)
const number = 'Enter a number.'
/** Nothing chosen yet comes as null. */
const chosen = (message: string) => z.number({ error: message }).int()
const id = z.number().int().positive()

// ---- The bank

export const statusLabels = { ready: 'Ready', draft: 'Draft' } as const
export const bankSorts = ['name', 'type', 'status', 'created_at', 'updated_at'] as const

/** Unknown words from an address fall back to the usual. */
export const bankFilter = z.object({
  sub: z.boolean().default(true),
  search: z.string().trim().max(100).catch(''),
  type: z.enum(['', ...choosableTypes]).catch(''),
  tag: z.string().max(60).catch(''),
  state: z.enum(['', ...statuses]).catch(''),
  creator: id.nullable().catch(null),
  sort: z.enum(bankSorts).catch('created_at'),
  desc: z.boolean().default(true),
  page: z.number().int().min(1).max(1_000_000).catch(1),
})
export type BankFilter = z.infer<typeof bankFilter>

export const categoryInput = z.object({
  /** Null: at the top. */
  parent_id: id.nullable(),
  name: upTo(200).min(1, 'Enter a name.'),
  info: upTo(10_000),
  id_number: upTo(100),
})
export type CategoryInput = z.infer<typeof categoryInput>

export const moveInput = z.object({ target: chosen('Choose a category.') })
export const deleteCategoryInput = z.object({ target: chosen('Choose where its questions go.') })
export const tagsInput = z.object({ tags: upTo(1000) })

// ---- Files

export const formats = {
  aiken: { label: 'Aiken format', summary: 'Plain text with multiple choice questions that have one right answer.' },
  gift: { label: 'GIFT format', summary: 'Plain text. Has most types: multiple choice, true or false, short answer, matching, numerical, essay and description.' },
  xml: { label: 'Moodle XML format', summary: 'Has every type except calculated, with feedback, hints and tags.' },
} as const
export type Format = keyof typeof formats
const format = z.enum(['aiken', 'gift', 'xml'])
export const questionFiles = ['txt', 'gift', 'xml']

export const importInput = z.object({
  format,
  category_id: chosen('Choose a category.'),
  file_categories: z.boolean(),
  match_grades: z.enum(['error', 'nearest']),
  stop_on_error: z.boolean(),
  file: upload.nullable().refine((file) => file !== null, 'Choose a file.'),
})
export const exportInput = z.object({ format, category_id: chosen('Choose a category.'), subcategories: z.boolean(), write_categories: z.boolean() })

// ---- Trying a question out

const markOf = z.number({ error: number }).min(0, 'Enter 0 or more.').max(999_999.99, 'Enter 999999.99 or less.')
export const previewSettings = z.object({ behaviour: z.enum(behaviourKeys), mark: markOf })

// ---- What a quiz contains

const slotMark = markOf.refine(twoDecimals, 'Use at most 2 decimals.')
export const markField = z.object({ mark: slotMark })
export const maxPointsInput = z.object({
  max_points: z.number({ error: number }).positive('Enter more than 0.').max(999_999, 'Enter 999999 or less.').refine(twoDecimals, 'Use at most 2 decimals.'),
})
export const perPageInput = z.object({ per_page: z.number().int().min(0).max(50) })
export const headingInput = z.object({ heading: upTo(200) })
export const mostPicked = 100
export const pickedInput = z.object({ picked: z.array(id).min(1, 'Tick at least one question.').max(mostPicked) })

export const mostRandom = 100
const wholeNumber = `Enter a whole number from 1 to ${mostRandom}.`
export const randomInput = z.object({
  category_id: chosen('Choose a category.'),
  subcategories: z.boolean(),
  tags: z.array(z.string().max(60)).max(20, 'Choose 20 tags or fewer.'),
  count: z.number({ error: wholeNumber }).int(wholeNumber).min(1, wholeNumber).max(mostRandom, wholeNumber),
})
export type RandomInput = z.infer<typeof randomInput>

export const counted = (count: number, one: string, many: string): string => (count === 1 ? one : many).replace(':count', String(count))
