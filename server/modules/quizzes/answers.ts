import { createHash } from 'node:crypto'
import type { Response } from '../../../shared/questions.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { conflict, fieldErrors, found, refuse } from '../../core/errors.ts'
import { isPast } from '../../rights/facts.ts'
import { quizAttempt } from '../../rights/index.ts'
import { canCheck, check as checkOnce, isBlank, keepRight, Mistake, sameResponse, stateOf } from '../questions/engine.ts'
import { type Answer, type Attempt, hold, pagesOf, quizOf } from './rows.ts'

/** What students answer while an attempt is open. Callers ask for the right first. */

/** Stands for a saved answer without its files, which are saved on their own. */
export function stampOf(response: Response | null): string {
  const { files, ...own } = response ?? {}
  return isBlank(own) ? '' : createHash('sha256').update(JSON.stringify(own)).digest('base64url').slice(0, 16)
}

const elsewhere = 'This answer was changed in another window.'
export const ended = 'This attempt has ended. Nothing more can be saved.'

/** Runs a change to one answer while nothing else can end or change its attempt. Null leaves it as it is. */
export async function change(
  ctx: Context,
  attemptId: number,
  answerId: number,
  work: (ctx: Context, answer: Answer, attempt: Attempt) => Promise<AnswerChange | null> | AnswerChange | null,
) {
  await inTransaction(ctx, async (ctx) => {
    const attempt = await hold(ctx, attemptId)
    if (attempt.status !== 'in_progress' || isPast(await quizAttempt.endsAt(ctx, attempt))) refuse(ended)
    const answer = found(await ctx.db.selectFrom('quiz_answers').selectAll().where('id', '=', answerId).where('quiz_attempt_id', '=', attemptId).executeTakeFirst()) as Answer
    if (await isLeft(ctx, answer, attempt)) refuse('You have left this page. Its answers can no longer change.')
    const next = await work(ctx, answer, attempt)
    if (!next) return
    const { response, tries, state } = next
    await ctx.db
      .updateTable('quiz_answers')
      .set({
        ...(response !== undefined && { response: response && JSON.stringify(response) }),
        ...(tries !== undefined && { tries: JSON.stringify(tries) }),
        ...(state !== undefined && { state }),
        updated_at: new Date(),
      })
      .where('id', '=', answerId)
      .execute()
  })
}

/** Without a way back only the questions of the current page can change. */
async function isLeft(ctx: Context, answer: Answer, attempt: Attempt): Promise<boolean> {
  if ((await quizOf(ctx, attempt.activity_id)).navigation !== 'sequential') return false
  const pages = pagesOf(await ctx.db.selectFrom('quiz_answers').select('page').distinct().where('quiz_attempt_id', '=', attempt.id).execute())
  return pages[attempt.current_page - 1] !== answer.page
}

type AnswerChange = Partial<Pick<Answer, 'response' | 'tries' | 'state'>>

export function mustBeOpen(answer: Answer): void {
  if (answer.state !== null) refuse('This question is finished. Its answer can no longer change.')
}

/**
 * Saves an answer that cleanResponse() went over. stamp: the saved answer this one was made from. When another window
 * saved something else since, nothing is overwritten. Gives the stamp of what is saved now.
 */
export async function save(ctx: Context, attemptId: number, answerId: number, clean: (question: Answer['question']) => Response | null, stamp: string): Promise<string> {
  let saved = ''
  await change(ctx, attemptId, answerId, (_, answer) => {
    mustBeOpen(answer)
    const { files, ...before } = answer.response ?? {}
    const response = clean(answer.question)
    saved = stampOf(answer.response)
    if (sameResponse(response ?? {}, isBlank(before) ? {} : before)) return null
    if (saved !== stamp) conflict(elsewhere)
    saved = stampOf(response)
    return { response: files?.length ? { text: '', ...response, files } : response }
  })
  return saved
}

/** "Check": marks the saved answer now, as the behaviour of the quiz says. */
export const check = (ctx: Context, attemptId: number, answerId: number, stamp: string): Promise<void> =>
  change(ctx, attemptId, answerId, (_, answer, { behaviour }) => {
    mustBeOpen(answer)
    const { question, answer_key: key, response, tries } = answer
    if (!canCheck(question, behaviour)) refuse()
    if (!response || isBlank(response)) return fieldErrors({ [`responses.${answerId}`]: 'Answer the question before you check it.' })
    if (stampOf(response) !== stamp) conflict(elsewhere)

    const result = checkOnce(question, key, response, tries ?? [], behaviour)
    if (!result) return null
    // Adaptive questions stay open until the attempt is submitted.
    const state = result.done ? stateOf(question, result.fraction, response) : behaviour === 'interactive' ? 'hint' : null
    return { tries: result.tries, state }
  })

/** "Try again": opens a question that is showing a hint. */
export const tryAgain = (ctx: Context, attemptId: number, answerId: number): Promise<void> =>
  change(ctx, attemptId, answerId, (_, { state, question, answer_key: key, response, tries }) => {
    if (state !== 'hint') refuse()
    const hint = key?.hints?.[(tries?.length ?? 0) - 1]
    return { state: null, ...(hint?.clear && { response: keepRight(question, key, response) }) }
  })

export async function flag(ctx: Context, attemptId: number, answerId: number, flagged: boolean): Promise<void> {
  const { numUpdatedRows } = await ctx.db.updateTable('quiz_answers').set({ flagged }).where('id', '=', answerId).where('quiz_attempt_id', '=', attemptId).executeTakeFirst()
  found(Number(numUpdatedRows) || null)
}

/** What the student typed cannot be saved: the message goes to its question. */
export function orMistake<Value>(answerId: number, read: () => Value): Value {
  try {
    return read()
  } catch (error) {
    if (error instanceof Mistake) return fieldErrors({ [`responses.${answerId}`]: error.message })
    throw error
  }
}
