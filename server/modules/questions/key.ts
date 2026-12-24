/**
 * The answer key of a question: question_versions.answer_key, and quiz_answers.answer_key once it is frozen. It never reaches the browser.
 * Empty lists and objects may be [] in rows that Noodle 1 wrote.
 */
export type Key = {
  /** All types. explanation: the general feedback, only in a frozen key. penalty: percent of the mark for each wrong try. */
  explanation?: string | null
  hints?: Hint[]
  penalty?: number
  combined?: Partial<Record<'correct' | 'partial' | 'incorrect', string>>
  show_count?: boolean
  /** Choices. fractions: percent by id. With correct alone it is all or nothing. */
  correct?: string[]
  fractions?: Record<string, number>
  feedback?: Record<string, string>
  /** short_answer (text), numeric (value, tolerance) and calculated (value is a formula). accepted, value and tolerance stand in old questions. */
  answers?: KeyAnswer[]
  case_sensitive?: boolean
  accepted?: string[]
  value?: number | string
  tolerance?: number
  units?: Unit[]
  unit_mode?: 'none' | 'optional' | 'required'
  unit_penalty?: number
  /** matching: stem id => option id. ordering: ids. */
  pairs?: Record<string, string>
  order?: string[]
  /** gap_select, cloze: the key of a small question for each gap. */
  gaps?: Record<string, GapKey>
  /** essay: only for whoever marks. */
  grader_info?: string
  /** calculated. values: the numbers this student got. */
  wildcards?: Wildcard[]
  decimals?: number
  values?: Record<string, number>
}
export type GapKey = Key & { type?: 'short_answer' | 'numeric' | 'single_choice' | 'multiple_choice'; weight?: number }
export type KeyAnswer = { text?: string; value?: number | string; tolerance?: number; fraction: number; feedback?: string }
export type Hint = { text: string; clear: boolean; count: boolean }
export type Unit = { name: string; multiplier: number }
export type Wildcard = { name: string; min: number; max: number; decimals: number }

export const isNumeric = (value: unknown): boolean =>
  typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(value)

/** 2.50 and "2.5" are written the same way, and 0.1 + 0.2 as 0.3. */
export const numberText = (value: number | string | null | undefined): string =>
  value === null || value === undefined || value === '' ? '' : String(Number(Number(value).toPrecision(14)))
