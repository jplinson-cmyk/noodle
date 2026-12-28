import { createHash } from 'node:crypto'
import { sql } from 'kysely'
import { z } from 'zod'
import { type Context, inTransaction } from '../../core/context.ts'
import { findColumn } from '../../core/gradebook.ts'
import { clean } from '../../core/text.ts'
import { issuerOf, read } from './keys.ts'
import { at, type Placed, placed, READ, SCORE, type Tool } from './launch.ts'
import { give, learners } from './scores.ts'
import { isNew, personId, seal, unseal } from './seal.ts'

/**
 * Scores an LTI 1.3 tool sends back (Assignment and Grade Services). The tool proves who it is with its own key, gets a
 * pass for an hour, and sends scores with that. Each activity is one line item.
 */

const PASS_SECONDS = 3600
/** Seconds a clock may be off. */
const CLOCK = 300

/** What a tool is told when it may not do this, in the words of the standard. */
export class Refusal extends Error {
  status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}
const refuse = (status: number, code: string): never => {
  throw new Refusal(status, code)
}

/** Gives a pass to a tool that signed its request. */
export async function token(ctx: Context, ask: (name: string) => string) {
  const signed = ask('client_assertion')
  const tool = await senders(ctx)
    .where('client_id', '=', clean(issuerOf(signed)))
    .executeTakeFirst()
  const claims = tool?.public_key ? read(signed, tool.public_key) : null

  // One answer for every reason, so nobody can find out which part was right.
  const isRight = ask('grant_type') === 'client_credentials' && ask('client_assertion_type') === 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
  if (!isRight || !tool || !claims || !isFresh(claims, tool)) return refuse(401, 'invalid_client')

  const wanted = ask('scope').split(' ')
  const scopes = [READ, SCORE].filter((scope) => wanted.includes(scope))
  if (scopes.length === 0) refuse(400, 'invalid_scope')
  return { access_token: seal({ grades_of_tool: tool.id, scopes }, PASS_SECONDS), token_type: 'Bearer', expires_in: PASS_SECONDS, scope: scopes.join(' ') }
}

export async function lineItem(ctx: Context, authorization: string, activityId: number) {
  const { activity } = await open(ctx, authorization, activityId, READ)
  const item = await findColumn(ctx, activity.id)
  return { id: at(`/lti/grades/${activity.id}`), label: activity.title, scoreMaximum: item?.max_points ?? 100, resourceLinkId: String(activity.id) }
}

/** A tool may give extra points, so scoreGiven can be more than scoreMaximum. The gradebook stops at the maximum. */
const scoreForm = z
  .object({
    userId: z.string(),
    timestamp: z
      .string()
      .regex(/^\d{4}-\d\d-\d\dT/)
      .transform((text) => Date.parse(text))
      // Refuses NaN, which stands for no time at all.
      .pipe(z.number()),
    gradingProgress: z.string(),
    scoreGiven: z.number().min(0).nullish(),
    scoreMaximum: z.number().positive().nullish(),
    comment: z
      .string()
      .catch('')
      .transform((comment) => comment.replace(/<[^>]*>/g, '').trim())
      .transform((comment) => clean(comment.slice(0, 5000))),
  })
  .refine((score) => score.scoreGiven == null || score.scoreMaximum != null)

export async function score(ctx: Context, authorization: string, activityId: number, body: string): Promise<void> {
  const { activity, tool } = await open(ctx, authorization, activityId, SCORE)
  const sent = scoreForm.safeParse(json(body)).data ?? refuse(400, 'invalid_score')
  const { userId, timestamp, gradingProgress, scoreGiven, scoreMaximum, comment } = sent

  // shortcut: tries every student of the course, which takes 30 ms for ten thousand. Store the ids when a course has more.
  const student = (await learners(ctx, activity).execute()).find((one) => personId(tool.id, one.user_id) === userId)
  if (!student) return refuse(404, 'unknown_user')

  // Not marked yet, so there is nothing to show.
  if (gradingProgress !== 'FullyGraded') return

  await inTransaction(ctx, async (ctx) => {
    if (!(await isLast(ctx, activity.id, student.user_id, timestamp))) refuse(409, 'newer_score_exists')
    await give(ctx, activity, student.user_id, scoreGiven == null || scoreMaximum == null ? null : Math.min(1, scoreGiven / scoreMaximum), comment || null)
  })
}

/** Scores may arrive in the wrong order. Remembers the time of this one, unless a newer one came before. Goes away with the person's account. */
async function isLast(ctx: Context, activityId: number, userId: number, moment: number): Promise<boolean> {
  const value = JSON.stringify(moment)
  const kept = await ctx.db
    .insertInto('user_preferences')
    .values({ user_id: userId, name: `lti_score_${activityId}`, value })
    .onConflict((conflict) => conflict.columns(['user_id', 'name']).doUpdateSet({ value, updated_at: new Date() }).where(sql<boolean>`user_preferences.value::bigint < ${moment}`))
    .returning('id')
    .executeTakeFirst()
  return kept !== undefined
}

/** The activity, when the pass is good for it. */
async function open(ctx: Context, authorization: string, activityId: number, scope: string): Promise<Placed> {
  const pass = unseal(z.object({ grades_of_tool: z.number(), scopes: z.array(z.string()) }), /^Bearer (.+)$/i.exec(authorization)?.[1]?.trim() ?? '')
  const tool = pass && (await senders(ctx).where('id', '=', pass.grades_of_tool).executeTakeFirst())
  if (!tool) return refuse(401, 'invalid_token')
  if (!pass.scopes.includes(scope)) refuse(403, 'insufficient_scope')
  const to = await placed(ctx, activityId)
  return to?.tool.id === tool.id ? to : refuse(404, 'not_found')
}

/** The tools that may send scores this way. */
const senders = (ctx: Context) =>
  ctx.db
    .selectFrom('lti_tools')
    .selectAll()
    .where('version', '=', '1.3')
    .where('is_enabled', '=', true)
    .where('accepts_grades', '=', true)
    .where('public_key', 'is not', null)
    .where('deleted_at', 'is', null)

function isFresh({ iss, sub, aud, exp, iat, jti }: Record<string, unknown>, tool: Tool): boolean {
  const now = Math.floor(Date.now() / 1000)
  return (
    iss === tool.client_id &&
    sub === tool.client_id &&
    [aud].flat().includes(at('/lti/token')) &&
    isWhole(exp) &&
    exp > now - CLOCK &&
    exp <= now + PASS_SECONDS + CLOCK &&
    isWhole(iat) &&
    iat <= now + CLOCK &&
    typeof jti === 'string' &&
    jti !== '' &&
    // Each request works once, and is remembered for as long as it could be repeated.
    isNew(`lti jti|${tool.id}|${createHash('sha1').update(jti).digest('hex')}`, exp - now + 2 * CLOCK)
  )
}

const isWhole = (value: unknown): value is number => Number.isInteger(value)

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
