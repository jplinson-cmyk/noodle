import { z } from 'zod'
import { type FileKind, upload, uploads } from './files.ts'

/** The settings and forms of the resources: what the browser sends, and what their activity types load and save. */

const keysOf = <Key extends string>(labels: Record<Key, string>) => z.enum(Object.keys(labels) as [Key, ...Key[]])

// ---- Text with a picture: a page, a chapter, a text area

const image = upload.nullable()
const image_alt = z.string().trim().max(300, 'Use at most 300 characters.')
type Picture = { image: string | null; image_alt: string }
const isDescribed = (text: Picture) => text.image === null || text.image_alt !== ''
const notDescribed = { path: ['image_alt'], error: 'Describe the image for people who cannot see it.' }

const body = z.string().max(200_000, 'Use at most 200000 characters.')
const isFilled = (text: Picture & { body: string }) => text.body.trim() !== '' || text.image !== null
const notFilled = { path: ['body'], error: 'Write some content or add an image.' }

// ---- Page

export const pageSettings = z
  .object({
    body,
    /** A new picture for the end of the text. */
    image,
    image_alt,
    show_title: z.boolean(),
    show_description: z.boolean(),
    show_modified: z.boolean(),
  })
  .refine(isFilled, notFilled)
  .refine(isDescribed, notDescribed)
export type PageSettings = z.infer<typeof pageSettings>

// ---- URL

export const linkDisplays = {
  auto: 'Automatic: open in a new tab',
  embed: 'Embed: inside its page on this site',
  open: 'Open: in the same tab',
  popup: 'New window',
} as const
export type LinkDisplay = keyof typeof linkDisplays

/** An address of a website. Anything else, such as javascript:, would run here or lead nowhere. */
export function isWebAddress(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null
  return url !== null && ['http:', 'https:'].includes(url.protocol) && /^https?:\/\//i.test(address)
}

export const linkSettings = z.object({
  url: z.string().trim().min(1, 'Enter an address.').max(2048, 'Use at most 2048 characters.').refine(isWebAddress, 'Enter an address that starts with http:// or https://.'),
  display: keysOf(linkDisplays),
})
export type LinkSettings = z.infer<typeof linkSettings>

/** A video of YouTube can only be shown inside another page under its own address for that. */
export function embedUrl(address: string): string {
  const [, video] = /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(address) ?? []
  return video ? `https://www.youtube-nocookie.com/embed/${video}` : address
}

// ---- File

export const fileDisplays = {
  auto: 'Automatic: show it if the browser can, otherwise download',
  embed: 'Embed: inside its page on this site',
  download: 'Force download',
  open: 'Open: on its own in the same tab',
  popup: 'New window',
} as const
export type FileDisplay = keyof typeof fileDisplays

export const fileSettings = z.object({
  /** A new file, which takes the place of the one that is there. */
  file: upload.nullable(),
  display: keysOf(fileDisplays),
  show_size: z.boolean(),
  show_type: z.boolean(),
  show_date: z.boolean(),
})
export type FileSettings = z.infer<typeof fileSettings>

/** What really happens: what a browser cannot show is downloaded. */
export const displayOf = (chosen: FileDisplay, kind: FileKind): Exclude<FileDisplay, 'auto'> =>
  chosen !== 'auto' && chosen !== 'embed' ? chosen : kind === 'other' ? 'download' : 'embed'

// ---- Folder

const mostFiles = 20

export const folderSettings = z.object({
  /** New files, for the top of the folder. */
  files: uploads(mostFiles),
  inline: z.boolean(),
  show_expanded: z.boolean(),
  show_download: z.boolean(),
})
export type FolderSettings = z.infer<typeof folderSettings>

/** "Week 1 / slides" is "Week 1/slides". Null is the top of the folder. */
export const folderPath = (typed: string): string | null =>
  typed
    .replace(/\s+/g, ' ')
    .split(/[/\\]/)
    .map((part) => part.replace(/[\x00-\x1f\x7f:*?"<>|]+/g, '').replace(/^[ .]+|[ .]+$/g, ''))
    .filter((part) => part !== '')
    .join('/') || null

const maxDepth = 5
const subFolder = z
  .string()
  .max(200, 'Use at most 200 characters.')
  .refine((typed) => (folderPath(typed)?.split('/').length ?? 0) <= maxDepth, `Use at most ${maxDepth} folders inside each other.`)

export const newFiles = z.object({ uploads: uploads(mostFiles).min(1, 'Choose a file.'), into: subFolder })
export const fileName = z.object({
  /** Without the ending, which stays: it decides which program opens the file. */
  name: z
    .string()
    .trim()
    .min(1, 'Enter a name.')
    .max(200, 'Use at most 200 characters.')
    .regex(/^[^/\\:*?"<>|\x00-\x1f\x7f]*$/, 'A name cannot contain / \\ : * ? " < > or |.'),
  folder: subFolder,
})

/** Where the ending of a name starts, such as the .pdf of notes.pdf. */
export const endingAt = (name: string): number => (name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length)

export type Tree<File> = { files: File[]; folders: Map<string, Tree<File>> }
/** Sub-folders exist only as the path on each file. The files come in order. */
export function treeOf<File extends { folder: string | null }>(files: File[]): Tree<File> {
  const tree: Tree<File> = { files: [], folders: new Map() }
  for (const file of files) {
    let branch = tree
    for (const name of file.folder?.split('/') ?? []) {
      const next = branch.folders.get(name) ?? { files: [], folders: new Map() }
      branch.folders.set(name, next)
      branch = next
    }
    branch.files.push(file)
  }
  return tree
}

// ---- Book

export const numberings = { none: 'None', numbers: 'Numbers', bullets: 'Bullets', indented: 'Indented' } as const
export type Numbering = keyof typeof numberings

export const bookSettings = z.object({ numbering: keysOf(numberings), custom_titles: z.boolean() })
export type BookSettings = z.infer<typeof bookSettings>

export const chapterForm = z
  .object({ title: z.string().trim().min(1, 'Enter a title.').max(255, 'Use at most 255 characters.'), is_subchapter: z.boolean(), body, image, image_alt })
  .refine(isFilled, notFilled)
  .refine(isDescribed, notDescribed)
export type ChapterForm = z.infer<typeof chapterForm>

type Place = { id: number; is_subchapter: boolean }
/**
 * The chapters after this one goes a place up (-1) or down (1), or null when it cannot. A chapter takes its subchapters along.
 * A subchapter goes alone, also into the next chapter, but never above the first.
 */
export function movedChapters<Chapter extends Place>(chapters: Chapter[], id: number, step: -1 | 1): Chapter[] | null {
  const alone = chapters.find((chapter) => chapter.id === id)?.is_subchapter
  const blocks: Chapter[][] = []
  for (const chapter of chapters) {
    if (chapter.is_subchapter && !alone && blocks.length > 0) blocks.at(-1)?.push(chapter)
    else blocks.push([chapter])
  }
  const from = blocks.findIndex((block) => block[0]?.id === id)
  const other = blocks[from + step]
  if (from < 0 || !other) return null
  const moved = blocks
    .with(from, other)
    .with(from + step, blocks[from] as Chapter[])
    .flat()
  return moved[0]?.is_subchapter ? null : moved
}

// ---- Text and media area

export const labelSettings = z
  .object({
    image,
    image_alt,
    /** A sound or film, which takes the place of the one that is there. */
    media: upload.nullable(),
    remove_media: z.boolean(),
  })
  .refine(isDescribed, notDescribed)
export type LabelSettings = z.infer<typeof labelSettings>

// ---- Choice

export const choiceLayouts = { vertical: 'Display vertically', horizontal: 'Display horizontally' } as const
export const choiceResults = {
  never: 'Do not publish results to students',
  answered: 'Show results to students after they answer',
  closed: 'Show results to students only after the choice is closed',
  always: 'Always show results to students',
} as const

export const mostOptions = 50
export const emptyOption: ChoiceSettings['options'][number] = { id: null, text: '', max_answers: 0 }

export const choiceSettings = z.object({
  /** A row without text is skipped. id: the option it changes, or null for a new one. */
  options: z
    .array(
      z.object({
        id: z.number().int().nullable(),
        text: z.string().trim().max(500, 'Use at most 500 characters.'),
        max_answers: z
          .number('Enter a number.')
          .int('Enter a whole number.')
          .min(0, 'Enter a number from 0 to 100000.')
          .max(100_000, 'Enter a number from 0 to 100000.')
          .nullable(),
      }),
    )
    .max(mostOptions, `Use at most ${mostOptions} options.`)
    .refine((options) => options.some((option) => option.text !== ''), 'Write at least one option.'),
  layout: keysOf(choiceLayouts),
  allow_update: z.boolean(),
  multiple: z.boolean(),
  limit_answers: z.boolean(),
  publish: keysOf(choiceResults),
  show_names: z.boolean(),
  show_unanswered: z.boolean(),
  include_inactive: z.boolean(),
})
export type ChoiceSettings = z.infer<typeof choiceSettings>

export const pick = z.object({ picked: z.array(z.number().int()).max(mostOptions) })
/** answers: ids. to: the option they go to. */
export const answerMove = z.object({ to: z.number('Choose an option.').int() })
