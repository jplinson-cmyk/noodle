import { randomInt } from 'node:crypto'
import { round } from '../../../shared/grades.ts'
import {
  type Behaviour,
  type Choice,
  type Gap,
  isChoice,
  picksFromList,
  type Question,
  type QuestionType,
  type Response,
  type Review,
  type Show,
  squish,
} from '../../../shared/questions.ts'
import { draw } from './formula.ts'
import { type GapKey, isNumeric, type Key, type KeyAnswer, numberText } from './key.ts'
import { Mistake } from './mistake.ts'

/**
 * How a question is frozen for a student, how an answer is read and marked, and what may be told about it afterwards.
 * Works on plain values, so attempts, previews, reviews and reports share it. Nothing here reads the database.
 *
 * snapshot(version)               what goes into quiz_answers.question and quiz_answers.answer_key
 * cleanResponse(question, sent)   what goes into quiz_answers.response. Throws a Mistake with words for the student
 * mark / fraction / points        the marks. null: a person has to mark it
 * review(question, key, ...)      what the browser may know of an answered question
 */

export type { Key } from './key.ts'
export { Mistake } from './mistake.ts'

type Asked = Pick<Question, 'type'> & Partial<Question>
type MaybeKey = Key | null | undefined
type MaybeResponse = Response | null | undefined
export type AnswerState = 'correct' | 'partial' | 'incorrect' | 'unanswered' | 'needs_marking' | 'information'

/** An answer that was checked before the attempt was handed in: quiz_answers.tries. */
export type Try = { response: Response | null; fraction: number | null; at?: string }

// ---- Marks

/** The mark for one answer that had no earlier tries. */
export const mark = (question: Asked, key: MaybeKey, max: number, response: MaybeResponse): number | null =>
  points({ question, answer_key: key, response, max_points: max }, 'deferred')

/** The share of the mark this answer earns, 0 to 1. */
export function fraction(question: Asked, key: MaybeKey, response: MaybeResponse): number | null {
  if (question.type === 'description' || !response || isBlank(response)) return 0
  const share = key || question.type === 'cloze' || question.type === 'gap_select' ? shareOf(question, key ?? {}, response) : null
  if (share === null) return null
  // Three times 33.33333% is meant to be everything.
  return Math.abs(share - 1) < 0.001 ? 1 : Math.max(0, Math.min(1, share))
}

function shareOf(question: Asked, key: Key, response: Response): number | null {
  switch (question.type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
      return choices(key, selected(response), question.type === 'multiple_choice')
    case 'short_answer':
      return key.answers || key.accepted ? (matchingWords(key, response)?.fraction ?? 0) / 100 : null
    case 'numeric': {
      if (!key.answers && key.value === undefined) return null
      const { answer, unitRight } = matchingNumber(key, response)
      const earned = (answer?.fraction ?? 0) / 100
      return unitRight ? earned : Math.max(0, earned - Number(key.unit_penalty ?? 0))
    }
    case 'matching':
      return sameShare(key.pairs, response.pairs)
    case 'ordering':
      return sameShare(key.order, response.order)
    case 'gap_select':
    case 'cloze': {
      let earned = 0
      let total = 0
      for (const gap of question.gaps ?? []) {
        const part = key.gaps?.[gap.id] ?? {}
        const weight = part.weight ?? 1
        total += weight
        earned += weight * gapShare(gap, part, response.gaps?.[gap.id])
      }
      return total > 0 ? earned / total : null
    }
    default:
      return null
  }
}

const isGiven = (value: unknown): boolean => (typeof value === 'object' && value !== null ? Object.keys(value).length > 0 : value != null && squish(String(value)) !== '')

export const isBlank = (response: MaybeResponse): boolean =>
  !response || ![response.text, response.selected, response.order, response.files, ...Object.values(response.pairs ?? {}), ...Object.values(response.gaps ?? {})].some(isGiven)

/** The state is about the answer itself: right after three tries is right, though it earns less. */
export function stateOf(question: Asked, share: number | null, response: MaybeResponse): AnswerState {
  if (question.type === 'description') return 'information'
  if (isBlank(response)) return 'unanswered'
  if (share === null) return 'needs_marking'
  return share >= 1 ? 'correct' : share > 0 ? 'partial' : 'incorrect'
}

const selected = (response: MaybeResponse): string[] => [...new Set([response?.selected ?? []].flat().filter((id) => typeof id === 'string'))]

function choices(key: Key, picked: string[], many: boolean): number | null {
  if (!key.fractions) return key.correct ? Number(key.correct.length > 0 && key.correct.length === picked.length && key.correct.every((id) => picked.includes(id))) : null
  const counted = many ? picked : picked.slice(0, 1)
  return Object.entries(key.fractions).reduce((sum, [id, percent]) => (counted.includes(id) ? sum + percent : sum), 0) / 100
}

type Parts = Record<string, string> | string[]

const countSame = (right: Parts = [], given: Parts = []): number => Object.entries(right).filter(([place, value]) => (given as Record<string, string>)[place] === value).length

function sameShare(right: Parts = [], given: Parts = []): number | null {
  const count = Object.keys(right).length
  return count === 0 ? null : countSame(right, given) / count
}

/** The share one gap earns. */
export function gapShare(gap: Gap, key: GapKey, value: string | string[] | undefined): number {
  const typed = gap.kind === 'text' || gap.kind === 'number'
  const response = typed ? { text: Array.isArray(value) ? '' : value } : { selected: [value ?? []].flat() }
  return fraction({ type: key.type ?? 'single_choice' }, key, response) ?? 0
}

/** The first accepted answer that fits. */
function matchingWords(key: Key, { text = '' }: Response): KeyAnswer | undefined {
  const answers = key.answers ?? (key.accepted ?? []).map((text) => ({ text, fraction: 100 }))
  const given = squish(String(text))
  return answers.find((answer) => fits(squish(answer.text ?? ''), given, key.case_sensitive ?? false))
}

/**
 * Whether the text is what the teacher wrote. * stands for anything, \* for a real asterisk.
 * Looked for piece by piece: as one regular expression, a line full of * could keep the server busy for hours.
 */
function fits(pattern: string, text: string, exact: boolean): boolean {
  const pieces = pattern.replaceAll('\\*', '\0').split('*')
  let at = 0
  return pieces.every((piece, index) => {
    const words = RegExp.escape(piece.replaceAll('\0', '*'))
    const search = new RegExp(`${index === 0 ? '^' : ''}${words}${index === pieces.length - 1 ? '$' : ''}`, exact ? 'gu' : 'giu')
    search.lastIndex = at
    if (!search.test(text)) return false
    at = search.lastIndex
    return true
  })
}

/** The first answer that fits, and whether the unit was right. */
function matchingNumber(key: Key, response: Response): { answer: KeyAnswer | null; unitRight: boolean } {
  const answers = key.answers ?? [{ value: key.value, tolerance: key.tolerance, fraction: 100 }]
  let text = String(response.text ?? '').trim()
  let unitRight = true
  let multiplier = 1

  if ((key.unit_mode ?? 'none') !== 'none') {
    let unit = String(response.unit ?? '').trim()
    const together = unit === '' ? /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/iu.exec(text) : null
    if (together) [, text = '', unit = ''] = together
    const known = key.units?.find((one) => one.name === unit)
    unitRight = known !== undefined || (unit === '' && key.unit_mode === 'optional')
    multiplier = Number(known?.multiplier ?? 1) || 1
  }

  const given = Number(text) / multiplier
  if (!isNumeric(text) || !Number.isFinite(given)) return { answer: null, unitRight }
  const near = ({ value, tolerance = 0 }: KeyAnswer) => {
    if (!isNumeric(value)) return false
    // 3.15 is within 0.01 of 3.14, but for a computer the gap is slightly more.
    const rounding = 4 * Number.EPSILON * Math.max(1, Math.abs(Number(value)), Math.abs(given))
    return Math.abs(given - Number(value)) <= Number(tolerance) + rounding
  }
  return { answer: answers.find(near) ?? null, unitRight }
}

// ---- Several tries

/** What each wrong try costs, in percent of the mark of the question. */
export const penaltyOf = (key: MaybeKey, behaviour: Behaviour): number => (behaviour === 'adaptive' || behaviour === 'interactive' ? (key?.penalty ?? 100 / 3) : 0)

/** Whether "Check" does anything for this question. Nobody can mark an essay on the spot. */
export const canCheck = (question: Asked, behaviour: Behaviour): boolean => behaviour !== 'deferred' && question.type !== 'essay' && question.type !== 'description'

/** The same answer twice: 3 and 3.0 are the same, too. */
export function sameResponse(one: unknown, other: unknown): boolean {
  if (typeof one === 'object' && typeof other === 'object' && one && other) {
    const keys = Object.keys(one)
    return keys.length === Object.keys(other).length && keys.every((key) => key in other && sameResponse(one[key as never], other[key as never]))
  }
  return one === other || (isNumeric(one) && isNumeric(other) && Number(one) === Number(other))
}

type Answered = { question: Asked; answer_key: MaybeKey; response: MaybeResponse; tries?: Try[] | null }

/** The share of the mark one answer earns, counting earlier tries. A last answer that was never checked counts as one more try. */
export function shareEarned({ question, answer_key: key, response, tries }: Answered, behaviour: Behaviour): number | null {
  if (!tries?.length || behaviour === 'deferred' || behaviour === 'immediate') return fraction(question, key, response)

  const responses = tries.map((one) => one.response)
  if (!isBlank(response) && !sameResponse(response, responses.at(-1))) responses.push(response as Response)

  const cost = penaltyOf(key, behaviour) / 100
  const earned: number[] = []
  for (const [index, one] of responses.entries()) {
    const share = fraction(question, key, one)
    if (share === null) return null
    earned.push(Math.max(0, share - index * cost))
  }
  // Adaptive keeps the best try. Interactive stops at the last one.
  return behaviour === 'interactive' ? (earned.at(-1) as number) : Math.max(...earned)
}

/** The mark for one answer. As many decimals as the column keeps: two would change the total of three thirds. */
export function points(answer: Answered & { max_points: number }, behaviour: Behaviour): number | null {
  const share = shareEarned(answer, behaviour)
  return share === null ? null : round(share * answer.max_points, 5)
}

/** One "Check" of an answer that is still open. Null: the same answer again, which costs nothing. done: it can no longer change. Not done in interactive: the hint shows. */
export function check(question: Asked, key: MaybeKey, response: Response, tries: Try[], behaviour: Behaviour): { tries: Try[]; fraction: number | null; done: boolean } | null {
  const last = tries.at(-1)
  if (last && behaviour !== 'interactive' && sameResponse(last.response, response)) return null
  const share = fraction(question, key, response)
  const all = [...tries, { response, fraction: share, at: new Date().toISOString() }]
  const done = behaviour === 'immediate' || (behaviour === 'interactive' && ((share ?? 0) >= 1 || all.length > (key?.hints?.length ?? 0)))
  return { tries: all, fraction: share, done }
}

/** The right parts of an answer, for a hint that clears the rest. Null when nothing is left. */
export function keepRight(question: Asked, key: MaybeKey, response: MaybeResponse): Response | null {
  const only = <Value>(given: Record<string, Value> | undefined, right: (id: string, value: Value) => boolean) =>
    Object.fromEntries(Object.entries(given ?? {}).filter(([id, value]) => right(id, value)))
  let kept: Response | null = null
  if (question.type === 'multiple_choice') kept = { selected: selected(response).filter((id) => key?.correct?.includes(id)) }
  if (question.type === 'matching') kept = { pairs: only(response?.pairs, (stem, option) => key?.pairs?.[stem] === option) }
  if (question.gaps) {
    const gaps = new Map(question.gaps.map((gap) => [gap.id, gap]))
    kept = { gaps: only(response?.gaps, (id, value) => gapShare(gaps.get(id) ?? { id, kind: 'text' }, key?.gaps?.[id] ?? {}, value) >= 1) }
  }
  return isBlank(kept) ? null : kept
}

// ---- In words

/** Feedback for what this student answered: the text of each picked or matched answer, then the message for the result. */
export function feedbackFor(question: Asked, key: MaybeKey, response: MaybeResponse): string[] {
  if (!response || isBlank(response)) return []
  const texts: (string | undefined)[] = []
  if (picksFromList(question.type)) texts.push(...selected(response).map((id) => key?.feedback?.[id]))
  if (question.type === 'short_answer') texts.push(matchingWords(key ?? {}, response)?.feedback)
  if (question.type === 'numeric') texts.push(matchingNumber(key ?? {}, response).answer?.feedback)

  const state = stateOf(question, fraction(question, key, response), response)
  texts.push(key?.combined?.[state as 'correct'])
  if (key?.show_count && state === 'partial') {
    const count = countRight(question, key, response)
    texts.push(`You have ${count} right ${count === 1 ? 'answer' : 'answers'}.`)
  }
  return texts.filter((text) => text !== undefined && text.trim() !== '') as string[]
}

/** How many parts of the answer are right. */
export function countRight(question: Asked, key: MaybeKey, response: MaybeResponse): number {
  switch (question.type) {
    case 'multiple_choice':
      return selected(response).filter((id) => key?.correct?.includes(id)).length
    case 'matching':
      return countSame(key?.pairs, response?.pairs)
    case 'ordering':
      return countSame(key?.order, response?.order)
    case 'gap_select':
    case 'cloze':
      return (question.gaps ?? []).filter((gap) => gapShare(gap, key?.gaps?.[gap.id] ?? {}, response?.gaps?.[gap.id]) >= 1).length
    default:
      return Number((fraction(question, key, response) ?? 0) >= 1)
  }
}

const textsOf = (options: Choice[] = [], ids: string[] = []): string[] => options.filter((option) => ids.includes(option.id)).map((option) => option.text)
const textOf = (options: Choice[] = [], id?: string): string => options.find((option) => option.id === id)?.text ?? ''
const inPairs = (question: Asked, pairs: Record<string, string> = {}): string =>
  (question.stems ?? []).map((stem) => `${squish(stem.text)} -> ${textOf(question.options, pairs[stem.id])}`).join('; ')
const inOrder = (question: Asked, order: string[] = []): string => order.map((id) => textOf(question.items, id)).join(' > ')
const gapText = (gap: Gap, value: string | string[] = ''): string => (gap.options ? textsOf(gap.options, [value].flat()).join(', ') : String(value))

/** What the student answered, as one line of plain text. Empty when unanswered. */
export function describe(question: Asked, response: MaybeResponse): string {
  if (!response || isBlank(response)) return ''
  switch (question.type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
      return textsOf(question.options, selected(response)).join('; ')
    case 'matching':
      return inPairs(question, response.pairs)
    case 'ordering':
      return inOrder(question, response.order)
    case 'gap_select':
    case 'cloze':
      return (question.gaps ?? []).map((gap) => `${gap.id}: ${gapText(gap, response.gaps?.[gap.id])}`).join('; ')
    case 'essay':
      return `${response.text ?? ''}${response.files?.length ? ` [${response.files.map((file) => file.name).join(', ')}]` : ''}`.trim()
    default:
      return `${response.text ?? ''} ${response.unit ?? ''}`.trim()
  }
}

/** The answer worth most, the first of them. */
const best = (answers: KeyAnswer[] = []): KeyAnswer | undefined => answers.toSorted((a, b) => b.fraction - a.fraction)[0]

/** The right answer, as one line of plain text. Empty when a person marks the question. */
export function rightAnswer(question: Asked, key: MaybeKey): string {
  switch (question.type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
      return textsOf(question.options, key?.correct).join('; ')
    case 'short_answer':
      return key?.answers ? (best(key.answers)?.text ?? '') : (key?.accepted ?? []).join(', ')
    case 'numeric':
      return `${numberText(key?.answers ? best(key.answers)?.value : key?.value)} ${key?.units?.[0]?.name ?? ''}`.trim()
    case 'matching':
      return inPairs(question, key?.pairs)
    case 'ordering':
      return inOrder(question, key?.order)
    case 'gap_select':
    case 'cloze':
      return (question.gaps ?? [])
        .map((gap) => `${gap.id}: ${rightAnswer({ type: key?.gaps?.[gap.id]?.type ?? 'single_choice', options: gap.options }, key?.gaps?.[gap.id])}`)
        .join('; ')
    default:
      return ''
  }
}

/** A response that earns the full mark, to fill in a preview. Null when a person marks the question. */
export function rightResponse(question: Asked, key: MaybeKey): Response | null {
  switch (question.type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
      return { selected: key?.correct ?? [] }
    case 'short_answer':
      return { text: key?.answers ? rightAnswer(question, key) : (key?.accepted?.[0] ?? '') }
    case 'numeric':
      return question.unit_input === 'select' ? { text: rightAnswer(question, { ...key, units: [] }), unit: key?.units?.[0]?.name ?? '' } : { text: rightAnswer(question, key) }
    case 'matching':
      return { pairs: { ...key?.pairs } }
    case 'ordering':
      return { order: key?.order ?? [] }
    case 'gap_select':
    case 'cloze':
      return { gaps: Object.fromEntries((question.gaps ?? []).map((gap) => [gap.id, rightGap(gap, key?.gaps?.[gap.id] ?? {})])) }
    default:
      return null
  }
}

function rightGap(gap: Gap, key: GapKey): string | string[] {
  if (gap.kind === 'text' || gap.kind === 'number') return rightResponse({ type: key.type ?? 'short_answer' }, key)?.text ?? ''
  if (gap.kind === 'checks') return key.correct ?? []
  return Object.entries(key.fractions ?? {}).toSorted(([, a], [, b]) => b - a)[0]?.[0] ?? key.correct?.[0] ?? ''
}

/** What the browser may know of an answered question. Everything the key holds goes out only when its own switch is on. */
export function review(question: Question, key: MaybeKey, response: MaybeResponse, show: Show): Review {
  return {
    question,
    response: response ?? null,
    blank: isBlank(response),
    correct: key && show.correct ? partsRight(question, key, response ?? {}) : null,
    rightOptions: show.answer && picksFromList(question.type) ? (key?.correct ?? []) : [],
    rightAnswer: show.answer && !picksFromList(question.type) ? rightAnswer(question, key) : '',
    feedback: [
      ...(show.specific ? feedbackFor(question, key, response) : []),
      ...(show.general && question.type !== 'description' && key?.explanation?.trim() ? [key.explanation] : []),
    ],
  }
}

function partsRight(question: Question, key: Key, response: Response): Record<string, boolean> {
  const each = (entries: [string, string][], right: (id: string, value: string) => boolean) => Object.fromEntries(entries.map(([id, value]) => [id, right(id, value)]))
  if (picksFromList(question.type))
    return each(
      Object.entries(selected(response)).map(([, id]) => [id, id]),
      (id) => key.correct?.includes(id) ?? false,
    )
  if (question.type === 'matching') return each(Object.entries(response.pairs ?? {}), (stem, option) => key.pairs?.[stem] === option)
  if (question.type === 'ordering') return each(Object.entries(response.order ?? []), (place, id) => key.order?.[Number(place)] === id)
  if (question.gaps) return Object.fromEntries(question.gaps.map((gap) => [gap.id, gapShare(gap, key.gaps?.[gap.id] ?? {}, response.gaps?.[gap.id]) >= 1]))
  return question.type === 'essay' ? {} : { text: (fraction(question, key, response) ?? 0) >= 1 }
}

// ---- From the browser

const longest: Partial<Record<QuestionType, number>> = { short_answer: 255, numeric: 50, essay: 50_000 }
const longestGap = 255

/**
 * Checks what the browser sent. Anything the question never offered is dropped. Null: unanswered.
 * The files of an essay are never taken from here: whoever saves keeps the ones the answer has.
 */
export function cleanResponse(question: Question, sent: MaybeResponse): Response | null {
  const response = read(question, sent ?? {})
  // The starting text of an essay is not an answer.
  const untouched = question.type === 'essay' && response?.text === (question.template ?? '').trim()
  return untouched || isBlank(response) ? null : response
}

function read(question: Question, sent: Response): Response | null {
  const max = longest[question.type] ?? longestGap
  switch (question.type) {
    case 'single_choice':
    case 'true_false':
      return { selected: offered(question.options, sent.selected).slice(0, 1) }
    case 'multiple_choice':
      return { selected: offered(question.options, sent.selected) }
    case 'numeric':
    case 'calculated':
      return readNumber(question, sent)
    case 'matching': {
      const known = (list: Choice[] | undefined, id: string) => list?.some((one) => one.id === id)
      return { pairs: Object.fromEntries(Object.entries(sent.pairs ?? {}).filter(([stem, option]) => known(question.stems, stem) && known(question.options, option))) }
    }
    case 'gap_select':
    case 'cloze':
      return { gaps: Object.fromEntries((question.gaps ?? []).map((gap) => [gap.id, readGap(gap, sent.gaps?.[gap.id])] as const).filter(([, value]) => value.length > 0)) }
    case 'ordering': {
      const order = [...new Set(sent.order)]
      return { order: order.length === question.items?.length && question.items.every((item) => order.includes(item.id)) ? order : [] }
    }
    case 'description':
      return null
    case 'essay':
      return { text: question.format === 'none' ? '' : shortText(sent.text, max) }
    default:
      return { text: shortText(sent.text, max) }
  }
}

/** In the order shown. */
const offered = (options: Choice[] = [], ids: string | string[] = []): string[] => options.filter((option) => [ids].flat().includes(option.id)).map((option) => option.id)

function shortText(text: unknown, max: number): string {
  const short = typeof text === 'string' ? text.trim() : ''
  if ([...short].length > max) throw new Mistake(`Use ${max.toLocaleString('en-GB')} characters or fewer. This change is not saved.`)
  return short
}

function readNumber(question: Question, sent: Response): Response {
  const menu = question.unit_input === 'select'
  // The unit is typed after the number.
  const written = question.unit_input === 'text'
  const text = shortText(sent.text, longest.numeric as number)
  if (text !== '' && !(written ? /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(\s*\D.*)?$/iu.test(text) : isNumeric(text))) {
    throw new Mistake(written ? 'Enter a number, then the unit, such as 3.14 m. This change is not saved.' : 'Enter a number, such as 3.14. This change is not saved.')
  }
  return menu ? { text, unit: question.units?.includes(sent.unit ?? '') ? sent.unit : '' } : { text }
}

function readGap(gap: Gap, value: string | string[] = ''): string | string[] {
  if (gap.kind === 'text' || gap.kind === 'number') return shortText(value, longestGap)
  const picked = offered(gap.options, value)
  return gap.kind === 'checks' ? picked : (picked[0] ?? '')
}

// ---- Freezing a question for one student

/** question_versions.content: the question as it is written, before it is frozen. */
export type Content = Partial<Omit<Question, 'type'>> & {
  /** The options of this question may be mixed. */
  shuffle?: boolean
  /** gap_select: [[2]] in the text means the second of these. */
  choices?: (Choice & { group: number })[]
}
export type Version = { type: string; text: string; content: unknown; answer_key: unknown; general_feedback: string | null }

export function shuffled<Item>(list: readonly Item[]): Item[] {
  const mixed = [...list]
  for (let last = mixed.length - 1; last > 0; last--) {
    const other = randomInt(last + 1)
    ;[mixed[last], mixed[other]] = [mixed[other] as Item, mixed[last] as Item]
  }
  return mixed
}

/** One version of a question as this student gets it, and the key kept apart from it. mix: the quiz mixes options, where the question allows it. */
export function snapshot(version: Version, mix = false): { question: Question; answer_key: Key } {
  const { shuffle = false, choices: words = [], prompt: prepared, ...content } = (version.content ?? {}) as Content
  const mixed = <Item>(list: Item[] = []) => (mix && shuffle ? shuffled(list) : list)
  const type = version.type as QuestionType
  const question: Question = { type, prompt: version.text, ...content }
  let key: Key = { ...(version.answer_key as Key | null) }

  if (isChoice(type)) question.options = mixed(content.options)
  if (type === 'matching') {
    question.stems = mixed(content.stems)
    // In the order they were written the menu would give the answers away.
    question.options = shuffled(content.options ?? [])
  }
  if (type === 'ordering') {
    // Never the right order by chance: a list nobody moved counts as not answered.
    do question.items = shuffled(content.items ?? [])
    while (question.items.length > 1 && question.items.every((item, place) => item.id === key.order?.[place]))
  }
  if (type === 'gap_select') Object.assign(question, numberGaps(version.text, words, key))
  // The written text holds the answers, so only the prepared one may be shown.
  if (type === 'cloze') {
    question.prompt = prepared ?? ''
    question.gaps = content.gaps?.map(({ shuffle, ...gap }) => (shuffle ? { ...gap, options: shuffled(gap.options ?? []) } : gap))
  }
  if (type === 'calculated') {
    const drawn = draw(version.text, key)
    question.type = 'numeric'
    question.prompt = drawn.prompt
    key = drawn.key
  }
  return { question, answer_key: { ...key, explanation: version.general_feedback } }
}

/** In the bank [[2]] means "word 2 belongs here". The student gets gaps numbered 1, 2, 3 instead, which give nothing away. Their keys go into key. */
function numberGaps(text: string, words: (Choice & { group: number })[], key: Key): Pick<Question, 'prompt' | 'gaps'> {
  const gaps: Gap[] = []
  key.gaps = {}
  const prompt = text.replace(/\[\[(\d+)\]\]/g, (all, number) => {
    const right = words[Number(number) - 1]
    if (!right) return all
    const id = String(gaps.length + 1)
    // Always mixed: in the order they were written the place of the right word is the number of the gap.
    const options = shuffled(words.filter((word) => word.group === right.group)).map((word) => ({ id: word.id, text: word.text }))
    gaps.push({ id, kind: 'select', options })
    ;(key.gaps as Record<string, GapKey>)[id] = { type: 'single_choice', correct: [right.id] }
    return `[[${id}]]`
  })
  return { prompt, gaps }
}
