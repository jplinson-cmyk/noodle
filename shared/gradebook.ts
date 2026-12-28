/** The forms and lists of the gradebook, for the server and the browser. The sums are in grades.ts. */
import { z } from 'zod'
import { AGGREGATIONS, type Aggregation, DISPLAYS, type Display, ITEM_TYPES } from './grades.ts'

export const TYPE_LABELS: Record<(typeof ITEM_TYPES)[number], string> = { value: 'Value', scale: 'Scale', text: 'Text (feedback only)', none: 'None' }

const id = z.number().int().positive()
const text = (most: number) => z.string().trim().max(most, `Use at most ${most} characters.`)
const amount = (name: string) =>
  z
    .number({ error: `Enter the ${name}.` })
    .multipleOf(0.01, 'Use at most 2 decimals.')
    .max(100_000, 'Enter 100000 or less.')
const whole = (least: number, most: number) => {
  const message = `Enter a whole number from ${least} to ${most}.`
  return z.number({ error: message }).int(message).min(least, message).max(most, message)
}
/** Empty: it is worked out. */
const weight = amount('weight').min(0, 'Enter 0 or more.').nullable()
const maximum = amount('maximum').positive('Enter more than 0.')
/** Empty: it starts at 0. */
const minimum = amount('minimum').min(-100_000, 'Enter -100000 or more.').nullable()
const display = z.enum(Object.keys(DISPLAYS) as [Display, ...Display[]])
const decimals = whole(0, 5)
/** As a date and time field gives it, in the person's own time zone. */
const moment = z.string().nullable()

/* Marks */

/** What a cell needs to know about its column. */
export type MarkRange = { type: string; min_points: number; max_points: number }

/** The number somebody typed, null for an empty cell, or undefined when it is no mark for this item. */
export function readMark(item: MarkRange, typed: string): number | null | undefined {
  const value = typed.trim()
  if (value === '') return null
  const number = Number(value)
  const fits = item.type === 'scale' ? /^\d+$/.test(value) && number >= 1 : item.type === 'value' && /^-?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(value) && number >= item.min_points
  return fits && number <= item.max_points ? number : undefined
}

export const markMessage = (item: MarkRange): string =>
  item.type === 'scale'
    ? 'Choose a word from the scale.'
    : item.type === 'value'
      ? `Enter a mark from ${item.min_points} to ${item.max_points}, with up to 2 decimals.`
      : 'This item takes feedback only.'

export const typedMark = z.string().max(100)
const feedback = z.string().max(20_000, 'Use at most 20000 characters.')

/** The dialog about one mark. */
export const markForm = z.object({ points: typedMark, feedback, excluded: z.boolean(), is_hidden: z.boolean(), hidden_until: moment, locked: z.boolean() })

/** With the mark and the feedback as they were when the dialog opened. */
export const savedMark = markForm.extend({ shown: markForm.pick({ points: true, feedback: true }) })

/** One line of "Single view". */
export const cells = z.object({ points: typedMark, feedback, excluded: z.boolean(), hidden: z.boolean(), locked: z.boolean() })
export type Cells = z.infer<typeof cells>

export const bulkForm = z.object({ bulk: z.enum(['empty', 'all']), bulk_points: typedMark.refine((value) => value.trim() !== '', 'Enter a grade.') })

/* Lists. Whoever changes the address by hand gets the normal list. */

const letter = z
  .string()
  .regex(/^[A-Z]?$/)
  .catch('')
const page = z.number().int().positive().catch(1)
export const pageSizes = [10, 25, 50, 100] as const

export const tableFilter = z.object({
  search: z.string().trim().max(200).catch(''),
  first: letter,
  last: letter,
  /** The first name, the last word of the name, or the id of an item. */
  sort: z
    .string()
    .regex(/^(name|last|\d{1,15})$/)
    .catch('name'),
  dir: z.enum(['asc', 'desc']).catch('asc'),
  page,
  perPage: z.literal(pageSizes).catch(25),
})

const day = z.iso.date().nullable().catch(null)

export const historyFilter = z.object({
  student: id.nullable(),
  item: id.nullable(),
  /** 'none': nobody typed it. */
  grader: z.union([id, z.literal('none')]).nullable(),
  from: day,
  to: day,
  /** Without the first grade of each cell. */
  revised: z.boolean(),
  page,
})

/** A column of the table: 'total-0' is the course total. */
export const columnKey = z.string().regex(/^(item|total)-\d{1,15}$/)
/** A row of the setup. */
export const rowKey = z.string().regex(/^(item|category)-\d{1,15}$/)

/* Grade items and categories */

export const itemForm = z
  .object({
    title: text(200).min(1, 'Enter a title.'),
    info: text(2000),
    id_number: text(100),
    type: z.enum(ITEM_TYPES),
    scale_id: id.nullable(),
    min_points: minimum,
    max_points: maximum,
    pass_points: amount('pass mark').nullable(),
    weight,
    extra_credit: z.boolean(),
    category_id: id.nullable(),
    display: display.nullable(),
    decimals: decimals.nullable(),
    is_visible: z.boolean(),
    hidden_until: moment,
    locked: z.boolean(),
    lock_after: moment,
  })
  .superRefine((item, ctx) => {
    const wrong = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    const least = item.type === 'value' ? (item.min_points ?? 0) : 0
    if (item.type === 'scale' && item.scale_id === null) wrong('scale_id', 'Choose a scale.')
    if (item.type === 'value' && least >= item.max_points) wrong('min_points', 'The minimum must be lower than the maximum.')
    if (item.pass_points !== null && item.pass_points < least) wrong('pass_points', 'The pass mark cannot be less than the minimum.')
    if (item.pass_points !== null && item.type !== 'scale' && item.pass_points > item.max_points) wrong('pass_points', 'The pass mark cannot be more than the maximum.')
  })
export type ItemForm = z.input<typeof itemForm>

export const newItem: ItemForm = {
  title: '',
  info: '',
  id_number: '',
  type: 'value',
  scale_id: null,
  min_points: 0,
  max_points: 100,
  pass_points: null,
  weight: null,
  extra_credit: false,
  category_id: null,
  display: null,
  decimals: null,
  is_visible: true,
  hidden_until: null,
  locked: false,
  lock_after: null,
}

export const categoryForm = z
  .object({
    /** The course total has no name of its own. */
    isTotal: z.boolean(),
    name: text(200),
    parent_id: id.nullable(),
    aggregation: z.enum(Object.keys(AGGREGATIONS) as [Aggregation, ...Aggregation[]]),
    exclude_empty: z.boolean(),
    drop_lowest: whole(0, 100),
    keep_highest: whole(0, 100),
    min_points: minimum,
    max_points: maximum,
    pass_points: amount('grade to pass').nullable(),
    weight,
    extra_credit: z.boolean(),
    display: display.nullable(),
    decimals: decimals.nullable(),
    is_visible: z.boolean(),
    hidden_until: moment,
    locked: z.boolean(),
    hides_partial_total: z.boolean(),
  })
  .superRefine((category, ctx) => {
    const wrong = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    const least = category.min_points ?? 0
    // Natural adds up the points inside, so there the range follows from the items.
    const natural = category.aggregation === 'natural'
    if (!category.isTotal && category.name === '') wrong('name', 'Enter a name.')
    if (least >= category.max_points) wrong('min_points', 'The minimum must be lower than the maximum.')
    if (category.pass_points === null) return
    if (category.pass_points < (natural ? 0 : least)) wrong('pass_points', natural ? 'Enter 0 or more.' : 'The grade to pass cannot be less than the minimum.')
    if (!natural && category.pass_points > category.max_points) wrong('pass_points', 'The grade to pass cannot be more than the maximum.')
  })
export type CategoryForm = z.input<typeof categoryForm>

export const newCategory: CategoryForm = {
  isTotal: false,
  name: '',
  parent_id: null,
  aggregation: 'natural',
  exclude_empty: true,
  drop_lowest: 0,
  keep_highest: 0,
  min_points: 0,
  max_points: 100,
  pass_points: null,
  weight: null,
  extra_credit: false,
  display: null,
  decimals: null,
  is_visible: true,
  hidden_until: null,
  locked: false,
  hides_partial_total: false,
}

/** Typed weights by row. */
export const weightsForm = z.object({ weights: z.record(rowKey, weight) })

/* Letters, scales and learning outcomes */

const isDifferent = (values: unknown[]) => new Set(values).size === values.length

export const lettersForm = z
  .object({
    /** False: the course uses the letters of the site. */
    own: z.boolean(),
    rows: z
      .array(z.object({ letter: text(20), lower: amount('lowest percentage').min(0, 'Enter a number from 0 to 100.').max(100, 'Enter a number from 0 to 100.').nullable() }))
      .max(100),
  })
  .superRefine(({ own, rows }, ctx) => {
    if (!own) return
    const wrong = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    const used = rows.filter(isUsed)
    if (used.length > 50) return wrong(['rows'], 'Use at most 50 letters.')
    for (const [index, row] of rows.entries()) {
      if (!isUsed(row)) continue
      if (row.letter === '') wrong(['rows', index, 'letter'], 'Enter a letter.')
      else if (used.some((other) => other !== row && other.letter === row.letter)) wrong(['rows', index, 'letter'], 'This letter is there twice.')
      if (row.lower === null) wrong(['rows', index, 'lower'], 'Enter the lowest percentage.')
      else if (used.some((other) => other !== row && other.lower === row.lower)) wrong(['rows', index, 'lower'], 'This percentage is there twice.')
    }
    if (!used.some((row) => row.lower === 0)) wrong(['rows'], 'One letter has to start at 0, so every grade gets a letter.')
  })
export type LettersForm = z.input<typeof lettersForm>
/** A row with nothing in it is left out. */
export const isUsed = (row: { letter: string; lower: number | null }) => row.letter !== '' || row.lower !== null

/** One word on each line, lowest first. */
export const wordsIn = (lines: string): string[] =>
  lines
    .split(/\r\n|\r|\n/)
    .map((word) => word.trim())
    .filter((word) => word !== '')

export const scaleForm = z.object({
  name: text(150).min(1, 'Enter a name.'),
  words: z
    .string()
    .max(5000, 'Use at most 5000 characters.')
    .refine((lines) => wordsIn(lines).length >= 2 && isDifferent(wordsIn(lines)), 'Write at least two different words, one on each line.'),
  description: text(5000),
})

export const outcomeForm = z.object({
  name: text(200).min(1, 'Enter a name.'),
  short_name: text(60).min(1, 'Enter a short name.'),
  description: text(20_000),
  scale_id: id.nullable(),
  /** Ids of the activities where it is practised. */
  linked: z.array(id).max(5000),
})

/* Files */

export const SEPARATORS = { comma: ',', semicolon: ';', tab: '\t' } as const
export type Separator = keyof typeof SEPARATORS
export const separators = Object.keys(SEPARATORS) as [Separator, ...Separator[]]

/** What each column of an import holds: 'email', 'item-1', 'feedback-1', 'new' for a new grade item, or nothing. */
export const importMap = z.array(z.string().regex(/^(email|new|(item|feedback)-\d{1,15})?$/)).max(1000)

export const exportForm = z.object({ items: z.array(id).max(1000), display, decimals, feedback: z.boolean(), separator: z.enum(separators), group: id.nullable() })
export type ExportForm = z.infer<typeof exportForm>
