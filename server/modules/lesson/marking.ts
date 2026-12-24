import { crc32 } from 'node:zlib'
import { type AnswerRow, type Given, isNumber } from '../../../shared/lesson.ts'
import type { Page } from './pages.ts'

/** Turns a student's answer into points, feedback and the jump that follows. */

type Question = Pick<Page, 'type' | 'answers' | 'allows_several'>
/** ids: the chosen rows, or for matching the text chosen for each pair. texts: the answer in words. */
export type Response = { ids: string[] | Record<string, string>; texts: string[] }
export type Marked = { response: Response; is_correct: boolean | null; points: number | null; feedback: string | null; jump: string }
/** The answer, and the row that says what follows from it. */
type Found = { response: Response; row: Partial<AnswerRow> }

const isRight = (row: AnswerRow): boolean => row.points > 0
const pairsOf = (page: Question): AnswerRow[] => page.answers.slice(2)

/** The most a student can earn here. */
export function maxPoints(page: Question, customScoring: boolean): number {
  const best = Math.max(0, ...page.answers.map((row) => row.points))
  return customScoring || best === 0 ? best : 1
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** In order of the alphabet, and chosen by number, so nothing shows which one belongs where. */
const optionsOf = (page: Question): string[] => [...new Set(pairsOf(page).map((pair) => pair.match))].sort(byName.compare)

/** What the browser may know about a question: never which answer is right. seed: the attempt, so the choices keep their order while someone thinks. */
export function question(page: Question, seed: number) {
  const bare = (rows: AnswerRow[]) => rows.map(({ id, text }) => ({ id, text }))
  const choices = page.type === 'matching' ? bare(pairsOf(page)) : ['content', 'true_false', 'choice'].includes(page.type) ? bare(page.answers) : []
  if (page.type === 'choice') choices.sort((a, b) => crc32(seed + a.id) - crc32(seed + b.id))
  return {
    choices,
    several: page.type === 'choice' && page.allows_several,
    options: page.type === 'matching' ? optionsOf(page) : [],
  }
}

/** Null when there is no answer to mark. */
export function mark(page: Question, given: Given | null, customScoring: boolean): Marked | null {
  const found = answerTo(page, given)
  if (!found) return null
  const { response, row } = found
  const points = row.points ?? 0
  const essay = page.type === 'essay'
  return {
    response,
    is_correct: essay ? null : points > 0,
    points: essay ? null : customScoring ? points : points > 0 ? 1 : 0,
    feedback: row.feedback || null,
    jump: row.jump ?? 'this',
  }
}

function answerTo(page: Question, given: Given | null): Found | null {
  switch (page.type) {
    case 'true_false':
    case 'choice':
      return choice(page, [given].flat())
    case 'short_answer':
    case 'numeric':
      return typed(page, given)
    case 'matching':
      return matching(page, given)
    case 'essay': {
      const text = typeof given === 'string' ? given.slice(0, 50_000).toWellFormed().trim() : ''
      return text ? { response: { ids: [], texts: [text] }, row: page.answers[0] ?? {} } : null
    }
    default:
      return null
  }
}

function choice(page: Question, ids: unknown[]): Found | null {
  const chosen = page.answers.filter((row) => ids.includes(row.id))
  const [first] = chosen
  if (!first || (chosen.length > 1 && !page.allows_several)) return null

  const response = { ids: chosen.map((row) => row.id), texts: chosen.map((row) => row.text) }
  if (!page.allows_several) return { response, row: first }

  // Every right answer and nothing else. Otherwise the first wrong one decides what the student reads.
  const wrong = chosen.find((row) => !isRight(row))
  if (wrong) return { response, row: wrong }
  const right = page.answers.filter(isRight)
  if (chosen.length === right.length) return { response, row: { ...right[0], points: maxPoints(page, true) } }
  return { response, row: { ...page.answers.find((row) => !isRight(row)), points: 0, feedback: 'Something is still missing.' } }
}

function typed(page: Question, given: unknown): Found | null {
  const text = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim().slice(0, 500).toWellFormed() : ''
  if (!text) return null
  const row = page.answers.find((one) => (page.type === 'numeric' ? numberFits(one.text, text) : textFits(one.text.toLowerCase(), text.toLowerCase())))
  return { response: { ids: row ? [row.id] : [], texts: [text] }, row: row ?? {} }
}

/** The key is one number, or "lowest:highest". */
function numberFits(key: string, given: string): boolean {
  const text = given.replace(',', '.')
  if (!isNumber(text)) return false
  const [low = '', high = low] = key.split(':')
  const number = Number(text)
  return number >= Number(low) - 1e-9 && number <= Number(high) + 1e-9
}

/** * stands for any text. Not a regular expression: a key with many stars would keep the server busy for minutes. */
function textFits(key: string, given: string): boolean {
  const [start = '', ...rest] = key.split('*')
  const end = rest.pop()
  if (end === undefined) return given === key
  if (given.length < start.length + end.length || !given.startsWith(start) || !given.endsWith(end)) return false

  let left = given.slice(start.length, given.length - end.length)
  for (const part of rest) {
    const at = left.indexOf(part)
    if (at < 0) return false
    left = left.slice(at + part.length)
  }
  return true
}

function matching(page: Question, given: Given | null): Found | null {
  if (given === null || typeof given === 'string' || Array.isArray(given)) return null
  const options = optionsOf(page)
  const pairs = pairsOf(page).map((pair) => ({ ...pair, chosen: options[given[pair.id] ?? -1] }))
  if (!pairs.every((pair) => pair.chosen !== undefined)) return null

  const right = pairs.every((pair) => pair.chosen === pair.match)
  return {
    response: { ids: Object.fromEntries(pairs.map((pair) => [pair.id, pair.chosen as string])), texts: pairs.map((pair) => `${pair.text} = ${pair.chosen}`) },
    row: page.answers[right ? 0 : 1] ?? {},
  }
}
