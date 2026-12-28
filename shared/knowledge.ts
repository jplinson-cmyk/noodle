import { z } from 'zod'
import { upload, uploads } from './files.ts'
import { isTitle, maxTitle, squish } from './knowledge-text.ts'

/** What the forms of glossaries and wikis send. */

const keysOf = <Labels extends object>(labels: Labels) => Object.keys(labels) as [keyof Labels & string, ...(keyof Labels & string)[]]
const atMost = (most: number) => `Use at most ${most} characters.`
/** Extra spaces mean nothing in a name. */
const name = (most: number, empty: string) =>
  z
    .string({ error: empty })
    .transform(squish)
    .pipe(z.string().min(1, empty).max(most, atMost(most)))
const written = (most: number, empty: string) =>
  z
    .string({ error: empty })
    .max(most, atMost(most))
    .refine((text) => text.trim() !== '', empty)

// ---- Glossaries

export const glossaryFormats = {
  dictionary: 'Simple, dictionary style',
  continuous: 'Continuous without author',
  full_author: 'Full with author',
  full: 'Full without author',
  encyclopedia: 'Encyclopedia',
  list: 'Entry list',
  faq: 'Questions and answers',
} as const
export type GlossaryFormat = keyof typeof glossaryFormats
/** A layout without authors must not name them in another place either. */
export const namesAuthors = (format: GlossaryFormat): boolean => format === 'full_author' || format === 'encyclopedia'

export const mostOnPage = 200
const onPage = `Enter a whole number from 1 to ${mostOnPage}.`

export const glossarySettings = z.object({
  approves_by_default: z.boolean(),
  always_editable: z.boolean(),
  allows_duplicates: z.boolean(),
  allows_comments: z.boolean(),
  auto_links: z.boolean(),
  display_format: z.enum(keysOf(glossaryFormats), { error: 'Choose one from the list.' }),
  // An empty field is no number, and not a 0 either.
  per_page: z.preprocess((value) => (value === '' || value === null ? Number.NaN : value), z.coerce.number({ error: onPage }).int(onPage).min(1, onPage).max(mostOnPage, onPage)),
  shows_alphabet: z.boolean(),
  shows_all: z.boolean(),
  shows_special: z.boolean(),
  allows_print: z.boolean(),
})
export type GlossarySettings = z.output<typeof glossarySettings>

export const maxFiles = 5
export const maxDefinition = 50_000
const maxKeywords = 20
export const maxConcept = 200
export const maxCategory = 100

/** Without the empty ones and without the same word twice, small and capital letters alike. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set([''])
  return names.map(squish).filter((one) => !seen.has(one.toLowerCase()) && seen.add(one.toLowerCase()))
}

const tooManyWords = `Use at most ${maxKeywords} keywords, each up to ${maxConcept} characters.`
const keywords = z
  .array(z.string())
  .transform(uniqueNames)
  .refine((names) => names.length <= maxKeywords && names.every((one) => one.length <= maxConcept), tooManyWords)

const entry = {
  concept: name(maxConcept, 'Enter a concept.'),
  definition: written(maxDefinition, 'Enter a definition.'),
  is_linked: z.boolean(),
  is_case_sensitive: z.boolean(),
  is_whole_word: z.boolean(),
}

/** As the form sends it: one keyword on each line. */
export const entryFields = z.object({
  ...entry,
  keywords: z
    .string()
    .max(20_000, tooManyWords)
    .transform((text) => text.split(/\r\n|\r|\n/))
    .pipe(keywords),
  categories: z.array(z.number().int().positive()).max(1000),
  uploads: uploads(maxFiles),
})
export type EntryValues = z.output<typeof entryFields>

/** One row of a spreadsheet, whose categories are names. */
export const entryRow = z.object({
  ...entry,
  keywords,
  categories: z
    .array(z.string())
    .transform(uniqueNames)
    .refine((names) => names.every((one) => one.length <= maxCategory), `The name of a category can have ${maxCategory} characters.`),
})
export type EntryRow = z.output<typeof entryRow>

export const categoryFields = z.object({ name: name(maxCategory, 'Enter a name.') })

export const maxComment = 5000
export const commentFields = z.object({ body: written(maxComment, 'Write a comment.') })

export const entryColumns = ['concept', 'definition', 'keywords', 'categories', 'linked', 'case sensitive', 'whole words'] as const
export const mostRows = 1000
export const importFields = z.object({ csv: upload.nullable().pipe(z.string({ error: 'Choose a CSV file.' })) })

// ---- Wikis

export const wikiModes = { collaborative: 'Collaborative wiki', individual: 'Individual wiki' } as const

export const wikiSettings = z.object({
  mode: z.enum(keysOf(wikiModes), { error: 'Choose one from the list.' }),
  first_page: name(maxTitle, 'Enter a name.').refine((title) => isTitle(title), 'Leave out square brackets and the | sign.'),
})
export type WikiSettings = z.output<typeof wikiSettings>

export const maxPageText = 100_000
export const pageFields = z.object({ body: written(maxPageText, 'Write the text of the page.') })
export const pageFiles = z.object({ uploads: uploads(10).refine((list) => list.length > 0, 'Choose a file.') })

export const wikiMaps = {
  list: 'Page list',
  index: 'Page index',
  links: 'Links of this page',
  orphaned: 'Orphaned pages',
  updated: 'Updated pages',
  mine: 'My contributions',
} as const
export type WikiMap = keyof typeof wikiMaps
