import type { Choice, Gap } from '../../../shared/questions.ts'
import { type GapKey, isNumeric } from './key.ts'
import { Mistake } from './mistake.ts'

/**
 * Reads the questions inside an "embedded answers" text: {1:SHORTANSWER:=Paris#Yes~%50%Lyon~Rome}
 * The number is the weight. = marks a right answer, %50% one worth half, # starts its feedback, ~ separates answers.
 * A backslash before } ~ # = or % makes it an ordinary character.
 */

type Kind = Pick<Gap, 'kind' | 'inline' | 'shuffle'> & { case?: true }

const text: Kind = { kind: 'text' }
const exact: Kind = { kind: 'text', case: true }
const number: Kind = { kind: 'number' }
const list = (kind: Gap['kind'], ...ways: ('inline' | 'shuffle')[]): Kind => ({ kind, ...Object.fromEntries(ways.map((way) => [way, true])) })

/** Long and short names of the kinds of gap. */
const kinds = new Map<string, Kind>([
  ...['SHORTANSWER', 'SA', 'MW'].map((name) => [name, text] as const),
  ...['SHORTANSWER_C', 'SAC', 'MWC'].map((name) => [name, exact] as const),
  ...['NUMERICAL', 'NM'].map((name) => [name, number] as const),
  ...['MULTICHOICE', 'MC'].map((name) => [name, list('select')] as const),
  ...['MULTICHOICE_S', 'MCS'].map((name) => [name, list('select', 'shuffle')] as const),
  ...['MULTICHOICE_V', 'MCV'].map((name) => [name, list('radio')] as const),
  ...['MULTICHOICE_VS', 'MCVS'].map((name) => [name, list('radio', 'shuffle')] as const),
  ...['MULTICHOICE_H', 'MCH'].map((name) => [name, list('radio', 'inline')] as const),
  ...['MULTICHOICE_HS', 'MCHS'].map((name) => [name, list('radio', 'inline', 'shuffle')] as const),
  ...['MULTIRESPONSE', 'MR'].map((name) => [name, list('checks')] as const),
  ...['MULTIRESPONSE_S', 'MRS'].map((name) => [name, list('checks', 'shuffle')] as const),
  ...['MULTIRESPONSE_H', 'MRH'].map((name) => [name, list('checks', 'inline')] as const),
  ...['MULTIRESPONSE_HS', 'MRHS'].map((name) => [name, list('checks', 'inline', 'shuffle')] as const),
])

/** Throws a Mistake that names the gap that cannot be read. */
export function parseCloze(written: string): { prompt: string; gaps: Gap[]; keys: Record<string, GapKey> } {
  const gaps: Gap[] = []
  const keys: Record<string, GapKey> = {}
  const prompt = written.replace(/\{(\d*):([A-Za-z_]+):((?:\\.|[^\\}])*)\}/gsu, (_, weight: string, name: string, code: string) => {
    const id = String(gaps.length + 1)
    const { gap, key } = readGap(id, name.toUpperCase(), code)
    gaps.push(gap)
    keys[id] = { weight: Math.max(1, Number(weight)), ...key }
    return `[[${id}]]`
  })
  if (gaps.length === 0) throw new Mistake('Write at least one gap, such as {1:SHORTANSWER:=Paris}.')
  return { prompt, gaps, keys }
}

/** What the student sees, and the key. */
function readGap(id: string, name: string, code: string): { gap: Gap; key: GapKey } {
  const found = kinds.get(name)
  if (!found) throw new Mistake(`Gap ${id} has an unknown type: ${name}.`)
  const { case: caseSensitive = false, ...kind } = found
  const answers = readAnswers(id, code)
  if (answers.every((answer) => answer.fraction <= 0)) throw new Mistake(`Gap ${id} has no right answer. Put = before it.`)

  if (kind.kind === 'text') return { gap: { id, ...kind }, key: { type: 'short_answer', answers, case_sensitive: caseSensitive } }
  if (kind.kind === 'number') {
    return {
      gap: { id, ...kind },
      key: {
        type: 'numeric',
        answers: answers.map(({ text, fraction, feedback }) => {
          const [value = '', tolerance = '0'] = text.split(':').map((part) => part.trim())
          // Any number will do.
          if (value === '*') return { value: 0, tolerance: Number.MAX_VALUE, fraction, feedback }
          if (!isNumeric(value) || !isNumeric(tolerance)) throw new Mistake(`Gap ${id} needs a number, such as {1:NUMERICAL:=3.14:0.01}.`)
          return { value: Number(value), tolerance: Math.abs(Number(tolerance)), fraction, feedback }
        }),
      },
    }
  }

  const options: Choice[] = answers.map((answer, index) => ({ id: `o${index + 1}`, text: answer.text }))
  const byId = <Value>(value: (answer: (typeof answers)[number]) => Value) => answers.map((answer, index) => [`o${index + 1}`, value(answer)] as const)
  const correct = byId((answer) => answer.fraction > 0).flatMap(([option, right]) => (right ? [option] : []))
  // Several boxes: the right ones share the mark, so ticking some of them earns some of it.
  const shared = kind.kind === 'checks' && answers.some((answer) => answer.fraction === 100)
  const share = (fraction: number) => (fraction === 100 ? 100 / correct.length : fraction === 0 ? -100 / correct.length : fraction)
  return {
    gap: { id, ...kind, options },
    key: {
      type: kind.kind === 'checks' ? 'multiple_choice' : 'single_choice',
      correct,
      fractions: Object.fromEntries(byId(({ fraction }) => (shared ? share(fraction) : fraction))),
      feedback: Object.fromEntries(byId((answer) => answer.feedback).filter(([, feedback]) => feedback !== '')),
    },
  }
}

function readAnswers(id: string, code: string): { text: string; fraction: number; feedback: string }[] {
  const plain = (text = '') => text.replace(/\\(.)/gsu, '$1').trim()
  return code.split(/(?<!\\)~/u).map((part) => {
    const [, sign, percent, text, feedback] = /^\s*(=|%(-?\d+(?:\.\d+)?)%)?(.*?)(?:(?<!\\)#(.*))?$/su.exec(part) ?? []
    const answer = { text: plain(text), fraction: sign === '=' ? 100 : Number(percent ?? 0), feedback: plain(feedback) }
    if (answer.text === '') throw new Mistake(`Gap ${id} has an empty answer.`)
    return answer
  })
}
