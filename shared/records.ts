import { z } from 'zod'
import { upload } from './files.ts'
import { isWebAddress } from './resources.ts'

/** The fields of a database activity, what each of them accepts and how an answer is stored. Server and browser both use it. */

export const fieldTypes = {
  text: { label: 'Short text', icon: 'bars-2' },
  textarea: { label: 'Text area', icon: 'document-text' },
  number: { label: 'Number', icon: 'hashtag' },
  date: { label: 'Date', icon: 'calendar' },
  menu: { label: 'Dropdown menu', icon: 'queue-list' },
  radio: { label: 'Radio buttons', icon: 'list-bullet' },
  multiselect: { label: 'Multiple selection menu', icon: 'numbered-list' },
  checkbox: { label: 'Checkboxes', icon: 'check-circle' },
  url: { label: 'Web address', icon: 'link' },
  picture: { label: 'Picture', icon: 'photo' },
  file: { label: 'File', icon: 'paper-clip' },
  location: { label: 'Latitude and longitude', icon: 'map-pin' },
} as const
export type FieldType = keyof typeof fieldTypes

export type RecordField = { id: number; type: FieldType; name: string; description: string | null; is_required: boolean; choices: string[] | null }

export const mostFields = 50
export const mostRows = 1000
export const entriesPerPage = 20

/** The teacher writes the list of choices. */
const listed = ['menu', 'radio', 'multiselect', 'checkbox'] as const
export const hasChoices = (type: FieldType): boolean => (listed as readonly string[]).includes(type)
/** Several answers, stored as JSON. */
export const isSeveral = ({ type }: Pick<RecordField, 'type'>): boolean => type === 'multiselect' || type === 'checkbox'
/** The answer is the id of a file. */
export const isFile = ({ type }: Pick<RecordField, 'type'>): boolean => type === 'picture' || type === 'file'
/** The name of a field in forms and answers. Never a bare number, which JavaScript would put into an order of its own. */
export const keyOf = ({ id }: { id: number }): string => `f${id}`

const atMost = (most: number) => `Use at most ${most} characters.`

// ---- What a teacher writes

const wrongChoice = 'Each choice needs 1 to 200 characters and cannot contain the | sign.'
const choices = z
  .array(z.string({ error: wrongChoice }))
  .nullish()
  .transform((list) => (list ?? []).map((one) => one.trim()).filter((one) => one !== ''))
  .refine((list) => list.length > 0, 'Write at least one choice.')
  .refine((list) => list.length <= 100, 'Write at most 100 choices.')
  .refine((list) => list.every((one) => one.length <= 200 && !one.includes('|')), wrongChoice)
  .refine((list) => new Set(list.map((one) => one.toLowerCase())).size === list.length, 'Write each choice only once.')

const described = {
  name: z
    .string({ error: 'Enter a name.' })
    .trim()
    .min(1, 'Enter a name.')
    .max(100, atMost(100))
    .regex(/^[^[\]]*$/, 'A field name cannot contain square brackets.'),
  description: z
    .string()
    .trim()
    .max(255, atMost(255))
    .nullish()
    .transform((text) => text || null),
  is_required: z.boolean().default(false),
}
/** One field, from the form of the teacher or from a preset file. */
export const fieldSchema = z.discriminatedUnion(
  'type',
  [
    z.object({ type: z.enum(listed), ...described, choices }),
    z.object({ type: z.enum(['text', 'textarea', 'number', 'date', 'url', 'picture', 'file', 'location']), ...described, choices: z.null().catch(null) }),
  ],
  { error: 'A field has a type that Noodle does not know.' },
)
export type FieldInput = z.input<typeof fieldSchema>
export type FieldValues = z.output<typeof fieldSchema>

/** An empty box means the automatic layout. */
const template = z
  .string()
  .max(20_000, atMost(20_000))
  .nullish()
  .transform((text) => (text?.trim() ? text : null))
export const templatesSchema = z.object({ list_template: template, single_template: template })

/** added, changed, author, or the id of a field as text: as it stands in the column. */
export const sortingSchema = z.object({ sort_by: z.string().max(20), sort_descending: z.boolean() })
export const fixedSorts = { added: 'Time added', changed: 'Time changed', author: 'Name of the author' }
export const sortOptions = (fields: RecordField[]) => [
  ...Object.entries(fixedSorts).map(([value, label]) => ({ value, label })),
  ...fields.filter((field) => !isFile(field)).map(({ id, name }) => ({ value: String(id), label: name })),
]

// ---- The settings of the activity

const upTo1000 = 'Enter a whole number from 0 to 1000.'
const count = z.number({ error: upTo1000 }).int(upTo1000).min(0, upTo1000).max(1000, upTo1000)
/** What the field for date and time gives. The server reads it with time.toUtc, which says so when it is no date. */
const localTime = z
  .string()
  .max(16, 'This is not a date.')
  .nullable()
  .transform((value) => value || null)

export const recordSettings = z
  .object({
    needs_approval: z.boolean(),
    edit_approved: z.boolean(),
    allows_comments: z.boolean(),
    entries_to_complete: count,
    entries_to_view: count,
    max_entries: count,
    read_only_from: localTime,
    read_only_until: localTime,
  })
  .refine((one) => !one.read_only_from || !one.read_only_until || one.read_only_from < one.read_only_until, {
    path: ['read_only_until'],
    error: 'The end must be after the start.',
  })
  .refine((one) => one.max_entries === 0 || Math.max(one.entries_to_complete, one.entries_to_view) <= one.max_entries, {
    path: ['max_entries'],
    error: 'Students could never add enough entries. Allow at least as many as you ask for.',
  })
export type RecordSettings = z.infer<typeof recordSettings>
export const newDatabase: RecordSettings = {
  needs_approval: false,
  edit_approved: false,
  allows_comments: false,
  entries_to_complete: 0,
  entries_to_view: 0,
  max_entries: 0,
  read_only_from: null,
  read_only_until: null,
}

// ---- The answers of an entry

const isDay = (text: string): boolean => {
  const day = /^\d{4}-\d\d-\d\d$/.test(text) ? new Date(text) : null
  // new Date() turns 30 February into March.
  return day !== null && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text)
}

/** 007.50 and 7.5 are the same number, so they are stored the same. Null when it is none, or too long for a number of the database. */
function numberIn(text: string): string | null {
  const [, sign = '', whole = '', part = ''] = /^(-?)0*(\d{1,15}?)(?:\.(?=\d{1,8}$)(\d*?)0*)?$/.exec(text) ?? []
  if (whole === '') return null
  const number = part ? `${whole}.${part}` : whole
  return number === '0' ? number : sign + number
}

/** "51.50,-0.12" as ['51.5', '-0.12'], or null. */
export function placeIn(text: string): [latitude: string, longitude: string] | null {
  const [latitude, longitude, ...more] = text.split(',').map((part) => numberIn(part.trim()))
  if (latitude == null || longitude == null || more.length > 0) return null
  return Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180 ? [latitude, longitude] : null
}

/** The answers of a field with several. Whatever a changed backup may have stored. */
export function severalIn(value: string | null | undefined): string[] {
  try {
    const list = JSON.parse(value ?? '')
    return Array.isArray(list) ? list.filter((one) => typeof one === 'string') : []
  } catch {
    return []
  }
}

type Read = { value: string | null } | { problem: string }

/** Checks one answer and gives it as it is stored: null when there is none. */
export function readAnswer(field: RecordField, input: string | string[] | null | undefined): Read {
  const { type, name, choices: known } = field
  const several = isSeveral(field)
  if (input != null && Array.isArray(input) !== several) return { problem: `Fill in ${name}.` }

  if (Array.isArray(input)) {
    if (input.some((one) => !known?.includes(one))) return { problem: `Choose ${name} from the list.` }
    // In the order of the teacher, each choice once.
    const chosen = (known ?? []).filter((one) => input.includes(one))
    if (chosen.length > 0) return { value: JSON.stringify(chosen) }
  }
  const text = typeof input === 'string' ? input.trim() : ''
  if (text === '') return field.is_required ? { problem: hasChoices(type) ? `Choose an answer for ${name}.` : `Fill in ${name}.` } : { value: null }

  if (type === 'number') {
    const value = numberIn(text)
    return value === null ? { problem: `Write ${name} as a number, for example 12 or 3.5.` } : { value }
  }
  if (type === 'location') {
    const value = placeIn(text)
    return value === null ? { problem: `Write ${name} as latitude, longitude, for example 51.5074, -0.1278.` } : { value: value.join(', ') }
  }
  if (type === 'date' && !isDay(text)) return { problem: `Write ${name} as a date, for example 2026-03-31.` }
  if (hasChoices(type) && !known?.includes(text)) return { problem: `Choose ${name} from the list.` }
  if (type === 'url' && (text.length > 2000 || !isWebAddress(text))) return { problem: `Write ${name} as an address that starts with http:// or https://.` }
  const most = type === 'textarea' ? 20_000 : type === 'text' ? 1000 : 2000
  return text.length > most ? { problem: `Use at most ${most} characters for ${name}.` } : { value: text }
}

const answerOf = (field: RecordField) =>
  z
    .union([z.string(), z.array(z.string()).max(100)])
    .nullish()
    .transform((input, ctx) => {
      const read = readAnswer(field, input)
      if ('value' in read) return read.value
      ctx.addIssue(read.problem)
      return z.NEVER
    })

/** upload: a new file, which takes the place of the old one. remove: the old one goes. */
const fileAnswer = ({ name, is_required }: RecordField, isKept: boolean) =>
  z
    .object({ upload: upload.nullable(), remove: z.boolean() })
    .refine((one) => !is_required || one.upload !== null || (isKept && !one.remove), { path: ['upload'], error: `Choose a file for ${name}.` })

const id = z.number().int().positive()
/** What the entry form sends. kept: the fields that have a file already, by keyOf(). */
export const entrySchema = (fields: RecordField[], kept: string[] = []) =>
  z.object({
    group: id.nullable(),
    values: z.object(Object.fromEntries(fields.filter((field) => !isFile(field)).map((field) => [keyOf(field), answerOf(field)]))),
    files: z.object(Object.fromEntries(fields.filter(isFile).map((field) => [keyOf(field), fileAnswer(field, kept.includes(keyOf(field)))]))),
  })
export type EntryInput = z.input<ReturnType<typeof entrySchema>>
export type EntryValues = z.output<ReturnType<typeof entrySchema>>

/** A stored answer as the entry form wants it. A choice that the teacher took off the list is no answer any more. */
export function inputOf(field: RecordField, value: string | null | undefined): string | string[] {
  if (isSeveral(field)) return severalIn(value).filter((one) => field.choices?.includes(one))
  return value == null || (hasChoices(field.type) && !field.choices?.includes(value)) ? '' : value
}

/** A stored answer as one cell of a spreadsheet. */
export const cellOf = (field: RecordField, value: string): string => (isSeveral(field) ? severalIn(value).join(' | ') : value)
/** The other way round: a cell as the entry form would send it. */
export const fromCell = (field: RecordField, cell: string): string | string[] =>
  isSeveral(field)
    ? cell
        .split('|')
        .map((one) => one.trim())
        .filter((one) => one !== '')
    : cell

/** "31 Mar 2026" needs a real day, and a restored backup may hold anything. */
export const dayIn = (value: string): string | null => (isDay(value) ? value : null)

export const commentSchema = z.object({ body: z.string().trim().min(1, 'Write a comment.').max(5000, atMost(5000)) })
export const importSchema = z.object({ csv: upload.nullable().refine((one) => one !== null, 'Choose a CSV file.'), group: id.nullable() })
export const presetSchema = z.object({ preset: upload.nullable().refine((one) => one !== null, 'Choose a preset file.') })

// ---- The teacher's own layout: Markdown where [[Field name]] stands for an answer

const tags = /\[\[([^[\]]+)\]\]|##(author|added|changed)##/g
export const fixedTags = ['##author##', '##added##', '##changed##']

/** A sign that no keyboard makes and Markdown leaves alone, around the place of an answer. */
const mark = '\u{e000}'

/** The layout with a mark at the place of each answer, for Markdown. A name that no field has stays as it is written. */
export function markPlaces(template: string, fields: Pick<RecordField, 'id' | 'name'>[]): string {
  const keys = new Map(fields.map((field) => [field.name.toLowerCase(), keyOf(field)]))
  return template.replaceAll(mark, '').replace(tags, (whole, name?: string, fixed?: string) => {
    const key = fixed ?? keys.get((name ?? '').toLowerCase())
    return key ? mark + key + mark : whole
  })
}

/**
 * The finished HTML of markPlaces() with an empty element at each place, which the page fills. Never inside a tag, where
 * an answer could add attributes of its own.
 */
export const openPlaces = (html: string): string =>
  html.replace(new RegExp(`<[^>]*>|${mark}(\\w+)${mark}`, 'g'), (whole, key?: string) =>
    key ? `<span data-answer="${key}"></span>` : whole.replace(new RegExp(`${mark}\\w+${mark}`, 'g'), ''),
  )

/** Keeps a layout working when a field gets another name. */
export const renameIn = (template: string | null, from: string, to: string): string | null =>
  template?.replace(tags, (whole, name?: string) => (name?.toLowerCase() === from.toLowerCase() ? `[[${to}]]` : whole)) ?? null

/** A layout to start from: every field with its name. */
export const exampleTemplate = (fields: Pick<RecordField, 'name'>[]): string => fields.map(({ name }) => `**${name.replace(/[\\*_`<>]/g, '\\$&')}**  \n[[${name}]]`).join('\n\n')

/** "Add one more entry to ...", for the page of the activity. */
export const moreEntries = (missing: number, why: string): string => `Add ${missing === 1 ? 'one more entry' : `${missing} more entries`} to ${why}.`
export const countEntries = (total: number): string => (total === 0 ? 'No entries.' : total === 1 ? 'One entry.' : `${total} entries.`)
