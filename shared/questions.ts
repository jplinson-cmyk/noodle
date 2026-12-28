import { z } from 'zod'

/**
 * Questions, for server and browser. What a question looks like, what a student sends, and the words around them.
 * How an answer is marked stands in server/modules/questions/engine.ts, because marking needs the key and the key stays on the server.
 */

export const questionTypes = {
  single_choice: {
    label: 'Multiple choice',
    summary: 'Pick one or several answers from a list. Each choice can be worth part of the mark and have its own feedback.',
    icon: 'list-bullet',
  },
  multiple_choice: {
    label: 'Multiple choice',
    summary: 'Pick one or several answers from a list. Each choice can be worth part of the mark and have its own feedback.',
    icon: 'list-bullet',
  },
  true_false: { label: 'True or false', summary: 'A statement that is either true or false.', icon: 'check-circle' },
  matching: { label: 'Matching', summary: 'Pair each item on the left with an answer from a menu.', icon: 'arrows-right-left' },
  short_answer: {
    label: 'Short answer',
    summary: 'Type a word or phrase. It is compared with the answers you accept, which may contain * as a wildcard.',
    icon: 'pencil',
  },
  numeric: { label: 'Numerical', summary: 'Type a number. You decide how far off it may be, and whether a unit is needed.', icon: 'hashtag' },
  essay: { label: 'Essay', summary: 'Write a longer answer. A person marks it.', icon: 'document-text' },
  calculated: {
    label: 'Calculated',
    summary: 'A numerical question whose numbers change from one attempt to the next. The answer is a formula.',
    icon: 'calculator',
  },
  cloze: { label: 'Embedded answers', summary: 'A text with several small questions inside it: menus, words and numbers.', icon: 'puzzle-piece' },
  gap_select: { label: 'Select missing words', summary: 'A text with gaps. Each gap is filled from a menu.', icon: 'chevron-up-down' },
  ordering: { label: 'Ordering', summary: 'Put a list of items in the right order.', icon: 'bars-3-bottom-left' },
  description: { label: 'Description', summary: 'Text or instructions between questions. It has no answer and no mark.', icon: 'information-circle' },
} as const

export type QuestionType = keyof typeof questionTypes
export const questionTypeKeys = Object.keys(questionTypes) as [QuestionType, ...QuestionType[]]
/** What the chooser offers. One entry covers one and several right choices. */
export const choosableTypes = questionTypeKeys.filter((type) => type !== 'multiple_choice')

export const isChoice = (type: string): boolean => type === 'single_choice' || type === 'multiple_choice'
/** Answered by picking from a list. */
export const picksFromList = (type: string): boolean => isChoice(type) || type === 'true_false'

/** How a quiz lets students check their answers. */
export const behaviours = {
  deferred: { label: 'Deferred feedback', summary: 'Students answer everything first. Marks and feedback come after they submit.' },
  adaptive: { label: 'Adaptive mode', summary: 'Students can check each answer and try again. Every wrong try costs part of the mark.' },
  adaptive_no_penalty: { label: 'Adaptive mode (no penalties)', summary: 'Students can check each answer and try again at no cost.' },
  immediate: { label: 'Immediate feedback', summary: 'Students check each answer once and see feedback straight away.' },
  interactive: {
    label: 'Interactive with multiple tries',
    summary: 'After a wrong try students read a hint and try again for fewer marks. A question allows one try more than it has hints.',
  },
} as const
export type Behaviour = keyof typeof behaviours
export const behaviourKeys = Object.keys(behaviours) as [Behaviour, ...Behaviour[]]

export type Choice = { id: string; text: string }
export type Gap = { id: string; kind: 'select' | 'radio' | 'checks' | 'text' | 'number'; options?: Choice[]; inline?: boolean; shuffle?: boolean }

/**
 * A question as a student sees it while answering, frozen in quiz_answers.question. Nothing in it gives the answer away.
 * The parts, by type:
 * - single_choice, multiple_choice, true_false: options, numbering, instructions
 * - matching: stems, options
 * - numeric (and calculated, which becomes numeric): unit_input, units
 * - essay: format, lines, required, template, attachments (-1: no limit), attachments_required, file_types, max_file_mb
 * - gap_select, cloze: the prompt holds [[1]], [[2]] where the gaps stand; gaps
 * - ordering: items
 */
export type Question = {
  type: QuestionType
  prompt: string
  options?: Choice[]
  numbering?: 'abc' | 'ABCD' | '123' | 'none'
  instructions?: boolean
  stems?: Choice[]
  items?: Choice[]
  gaps?: Gap[]
  unit_input?: 'text' | 'select'
  units?: string[]
  format?: 'editor' | 'editor_files' | 'plain' | 'monospaced' | 'none'
  lines?: number
  required?: boolean
  template?: string
  attachments?: number
  attachments_required?: number
  file_types?: string[]
  max_file_mb?: number | null
}

export type AnswerFile = { id: number; name: string; size: number }

/**
 * What a student answered, as the browser sends it and as quiz_answers.response keeps it. Null: nothing. By type:
 * - choices: selected (ids)          - short_answer, numeric, essay: text; numeric also unit, essay also files
 * - matching: pairs (stem => option) - gap_select, cloze: gaps (gap => text, or an id, or ids)
 * - ordering: order (ids)
 */
export type Response = {
  selected?: string[]
  text?: string
  unit?: string
  files?: AnswerFile[]
  pairs?: Record<string, string>
  gaps?: Record<string, string | string[]>
  order?: string[]
}

const part = z.string().max(300)
/** For the input of a procedure. cleanResponse() of the engine looks at it with the question beside it. */
export const responseInput = z
  .object({
    selected: z.array(part).max(100),
    text: z.string().max(200_000),
    unit: part,
    pairs: z.record(part, part),
    gaps: z.record(part, z.union([z.string().max(10_000), z.array(part).max(100)])),
    order: z.array(part).max(100),
  })
  .partial()
  .nullable()

/** One line, with single spaces. Signs nobody can see go from the ends. */
export const squish = (text: string): string => text.replace(/^[\s\u0085\u200b\u200e]+|[\s\u0085\u200b\u200e]+$/g, '').replace(/[\s\u0085\u1160\u3164]+/g, ' ')
/** The first letters, never half of one. */
export const letters = (text: string, max: number): string => [...text].slice(0, max).join('')
/** On one line, and cut with dots at the end. */
/** A number as a person writes it: no 0x10, no 1_000. */
export const isNumeric = (value: unknown): boolean =>
  typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(value)

export const shorten = (text: string, max: number): string => (squish(text).length > max ? `${letters(squish(text), max).trimEnd()}...` : squish(text))

/** One answered question, for reading. The server leaves out what the reader may not know: see review() of the engine. */
export type Review = {
  question: Question
  response: Response | null
  blank: boolean
  /** Whether each part of the answer is right: by id of the choice, stem or gap, by place in an ordering, or under "text". Null: not to be told. */
  correct: Record<string, boolean> | null
  /** Ids of the right choices. */
  rightOptions: string[]
  /** The right answer in words, for what is not chosen from a list. */
  rightAnswer: string
  /** Markdown. */
  feedback: string[]
}

/** What may be shown of an answered question. The same names as the review options of a quiz. */
export type Show = { correct: boolean; specific: boolean; general: boolean; answer: boolean }

// ---- Files of an essay

/** What "unlimited" means here. */
const mostFiles = 20

/** How many files this question takes. 0: none. */
export function maxFiles({ attachments = 0, format }: Pick<Question, 'attachments' | 'format'>): number {
  return attachments < 0 || (attachments === 0 && format === 'editor_files') ? mostFiles : attachments
}

/** The rules for the files of this question, for the student. */
export function filesText(question: Question): string {
  const most = maxFiles(question)
  const needed = question.attachments_required ?? 0
  return [
    most === 1 ? 'You can add 1 file.' : `You can add up to ${most} files.`,
    needed > 0 && (needed === 1 ? 'At least 1 file is needed.' : `At least ${needed} files are needed.`),
    question.file_types?.length && `Accepted types: ${question.file_types.join(', ')}.`,
    question.max_file_mb && `Up to ${question.max_file_mb} MB each.`,
  ]
    .filter(Boolean)
    .join(' ')
}
