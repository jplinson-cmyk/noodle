import type { Behaviour, Question, Response, Review } from '../../../shared/questions.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import { decrypt, encrypt } from '../../core/secret.ts'
import { version } from './bank.ts'
import {
  type AnswerState,
  canCheck,
  check,
  cleanResponse,
  countRight,
  feedbackFor,
  isBlank,
  type Key,
  keepRight,
  Mistake,
  review,
  rightResponse,
  shareEarned,
  snapshot,
  stateOf,
  type Try,
} from './engine.ts'

/** Staff try a question out. Nothing is saved: the browser keeps the try, and cannot read the key in it. */
type Held = { for: 'question-preview'; course: number; behaviour: Behaviour; question: Question; key: Key; tries: Try[]; hinting: boolean }

/** What the page shows after each step. */
export type Step = {
  held: string
  canCheck: boolean
  /** The last check was wrong and its hint shows, until "Try again". */
  hinting: boolean
  last: { state: AnswerState; feedback: string[]; hint: string; right: number | null; left: number } | null
  /** Once it is finished. share: of the mark, null when a person marks it. */
  result: { review: Review; share: number | null } | null
}

const show = { correct: true, specific: true, general: true, answer: true }

function stepOf(held: Held, result: Step['result'] = null): Step {
  const { question, key, behaviour, tries, hinting } = held
  const last = tries.at(-1)
  const hint = hinting ? key.hints?.[tries.length - 1] : undefined
  return {
    held: encrypt(JSON.stringify(held)),
    canCheck: canCheck(question, behaviour) && !hinting,
    hinting,
    last: last
      ? {
          state: stateOf(question, last.fraction, last.response),
          feedback: feedbackFor(question, key, last.response),
          hint: hint?.text ?? '',
          right: hint?.count ? countRight(question, key, last.response) : null,
          left: (key.hints?.length ?? 0) + 1 - tries.length,
        }
      : null,
    result,
  }
}

function read(text: string, courseId: number): Held {
  try {
    const held: Held = JSON.parse(decrypt(text))
    if (held.for === 'question-preview' && held.course === courseId) return held
  } catch {
    // Changed on the way, or from before APP_KEY changed.
  }
  return missing()
}

function answerOf({ question }: Held, sent: Response | null): Response | null {
  try {
    return cleanResponse(question, sent)
  } catch (error) {
    if (error instanceof Mistake) return fieldErrors({ answer: error.message })
    throw error
  }
}

const done = (held: Held, response: Response | null): Step => {
  const { question, key, tries, behaviour } = held
  return stepOf({ ...held, hinting: false }, { review: review(question, key, response, show), share: shareEarned({ question, answer_key: key, response, tries }, behaviour) })
}

/** The question comes from the bank of the course: ask that first. number: null for the latest version. */
export async function start(ctx: Context, courseId: number, questionId: number, number: number | null, behaviour: Behaviour) {
  const found = await version(ctx, questionId, number)
  const { question, answer_key: key } = snapshot(found, true)
  return {
    name: found.name,
    number: found.number,
    mark: found.default_mark,
    question,
    ...stepOf({ for: 'question-preview', course: courseId, behaviour, question, key, tries: [], hinting: false }),
  }
}

/** A response that earns the full mark. */
export function fillIn(courseId: number, text: string): Response | null {
  const { question, key } = read(text, courseId)
  return rightResponse(question, key)
}

/** Marks the answer now, as the chosen behaviour does in an attempt. */
export function checkAnswer(courseId: number, text: string, sent: Response | null): Step {
  const held = read(text, courseId)
  if (held.hinting || !canCheck(held.question, held.behaviour)) missing()
  const response = answerOf(held, sent)
  if (!response || isBlank(response)) return fieldErrors({ answer: 'Answer the question before you check it.' })

  const checked = check(held.question, held.key, response, held.tries, held.behaviour)
  if (!checked) return stepOf(held)
  const next = { ...held, tries: checked.tries, hinting: held.behaviour === 'interactive' && !checked.done }
  return checked.done ? done(next, response) : stepOf(next)
}

/** After a hint, which can clear what was wrong. */
export function tryAgain(courseId: number, text: string, sent: Response | null): { step: Step; response: Response | null } {
  const held = read(text, courseId)
  if (!held.hinting) missing()
  const { question, key, tries } = held
  const clears = key.hints?.[tries.length - 1]?.clear
  return { step: stepOf({ ...held, hinting: false }), response: clears ? keepRight(question, key, tries.at(-1)?.response) : sent }
}

export function finish(courseId: number, text: string, sent: Response | null): Step {
  const held = read(text, courseId)
  return done(held, answerOf(held, sent))
}
