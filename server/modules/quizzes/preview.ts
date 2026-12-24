import { randomBytes } from 'node:crypto'
import type { Response } from '../../../shared/questions.ts'
import { everythingShown, nothingShown, type OpenAnswer, type PanelItem } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { conflict, missing } from '../../core/errors.ts'
import { cleanResponse, points, review, rightResponse, stateOf } from '../questions/engine.ts'
import { orMistake } from './answers.ts'
import { type Drawn, draw, problem } from './draw.ts'
import { quizOf } from './rows.ts'
import { frameOf, openAnswer, panelOf } from './taking.ts'

/** Staff go through the quiz as students see it. There is no attempt, so nothing reaches the reports or the gradebook. */

/**
 * The newest preview of each person: the questions that were drawn, with their keys.
 * shortcut: in the memory of this program, so after a restart the page asks to be loaded again. Keep them in the database when more than one web program runs.
 */
const previews = new Map<number, { key: string; activityId: number; drawn: Drawn[] }>()
const most = 200

export async function start(ctx: PersonContext, activity: Activity) {
  if ((await problem(ctx, activity)) !== null) missing()
  const quiz = await quizOf(ctx, activity.id)
  const drawn = await draw(ctx, activity, quiz.shuffle_within, null)
  const key = randomBytes(9).toString('base64url')
  previews.delete(ctx.user.id)
  // A Map keeps the order in which things came, so the first one is the oldest.
  if (previews.size >= most) previews.delete(previews.keys().next().value as number)
  previews.set(ctx.user.id, { key, activityId: activity.id, drawn })

  const answers = drawn.map((one) => asAnswer(one, null))
  const panel = panelOf(answers, nothingShown)
  return {
    ...(await frameOf(ctx, activity, quiz, ctx.user.id)),
    key,
    panel,
    pages: Math.max(...panel.map((item) => item.page)),
    questions: answers.map((answer, index): OpenAnswer => openAnswer(answer, panel[index] as PanelItem, null, { behaviour: 'deferred' }, nothingShown)),
  }
}

/** Its id is its place in the quiz. */
const asAnswer = ({ answer_key, ...row }: Drawn, response: Response | null) => ({
  ...row,
  ...{ id: row.position, quiz_attempt_id: 0, response, points: null as number | null, feedback: null, marked_by: null, flagged: false, tries: null, state: null as string | null },
  ...{ created_at: null, updated_at: null },
})

function drawnFor(ctx: PersonContext, activity: Activity, key: string): Drawn[] {
  const preview = previews.get(ctx.user.id)
  if (preview?.key !== key || preview.activityId !== activity.id) return conflict('This preview is no longer here, because a newer one was started. Load the page again.')
  return preview.drawn
}

/** The right answer to every question that has one, by place in the quiz. */
export const fillIn = (ctx: PersonContext, activity: Activity, key: string): Record<number, Response> =>
  Object.fromEntries(
    drawnFor(ctx, activity, key).flatMap(({ position, question, answer_key }) => {
      const right = rightResponse(question, answer_key)
      return right ? [[position, right]] : []
    }),
  )

/** Marks the preview. An answer that cannot be read is an error under its question. */
export function finish(ctx: PersonContext, activity: Activity, key: string, responses: Record<string, Response | null>) {
  const drawn = drawnFor(ctx, activity, key)
  const answers = drawn.map((one) => {
    const answer = asAnswer(
      one,
      orMistake(one.position, () => cleanResponse(one.question, responses[one.position])),
    )
    const earned = points({ ...answer, answer_key: one.answer_key }, 'deferred')
    return { ...answer, points: earned, state: stateOf(one.question, earned === null ? null : earned / Math.max(0.01, one.max_points), answer.response) }
  })
  const panel = panelOf(answers, everythingShown)
  return {
    panel,
    earned: answers.reduce((sum, answer) => sum + (answer.points ?? 0), 0),
    possible: answers.reduce((sum, answer) => sum + answer.max_points, 0),
    questions: answers.map((answer, index) => ({
      ...(panel[index] as PanelItem),
      max_points: answer.max_points,
      points: answer.points,
      review: review(answer.question, drawn[index]?.answer_key, answer.response, everythingShown),
    })),
  }
}
