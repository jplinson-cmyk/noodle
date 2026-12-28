import { createHash, randomUUID } from 'node:crypto'
import { round } from '../../../shared/grades.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { decrypt } from '../../core/secret.ts'
import { type Element, parse, tag } from '../questions/formats/xml.ts'
import { at, placed, type Tool } from './launch.ts'
import { type Params, signature } from './oauth1.ts'
import { give, learners } from './scores.ts'
import { isNew, readResultId, same } from './seal.ts'

/**
 * Scores an LTI 1.1 tool sends back (Basic Outcomes). Every request is signed with the tool's secret and names a
 * student by the sealed id the launch gave out.
 */

/** Seconds a clock may be off, and so how long a used nonce must be remembered on both sides. */
const CLOCK = 300

export async function outcome(ctx: Context, body: Buffer, authorization: string): Promise<{ status: number; xml: string }> {
  const message = read(body)
  const id = inside(message, 'imsx_POXHeader', 'imsx_POXRequestHeaderInfo', 'imsx_messageIdentifier')?.text.trim() ?? ''
  const request = inside(message, 'imsx_POXBody')?.children[0]
  const record = inside(request, 'resultRecord')
  const ref = readResultId(inside(record, 'sourcedGUID', 'sourcedId')?.text.trim() ?? '')
  const tool = ref && (await senderOf(ctx, ref.toolId))

  // One answer for every reason, so nobody can find out which part was right.
  if (!ref || !tool || !isSigned(authorization, body, tool)) return { status: 401, xml: reply(id, '', 'failure', 'The request could not be verified.') }

  const action = request ? nameOf(request).split('Request')[0] : ''
  const answer = (result: Result, text: string, score?: string) => ({ status: 200, xml: reply(id, action ?? '', result, text, score) })

  const to = await placed(ctx, ref.activityId)
  const student = to?.tool.id === tool.id && (await learners(ctx, to.activity).where('enrolments.user_id', '=', ref.userId).executeTakeFirst())
  if (!to || !student) return answer('failure', 'This student no longer takes part.')

  switch (action) {
    case 'readResult':
      return answer('success', 'Result read.', await scoreOf(ctx, ref))
    case 'deleteResult':
      await inTransaction(ctx, (ctx) => give(ctx, to.activity, ref.userId, null))
      return answer('success', 'Result deleted.')
    case 'replaceResult': {
      const text = inside(record, 'result', 'resultScore', 'textString')?.text.trim() ?? ''
      const score = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : -1
      if (score < 0 || score > 1) return answer('failure', 'The score must be between 0 and 1.')
      await inTransaction(ctx, (ctx) => give(ctx, to.activity, ref.userId, score))
      return answer('success', 'Score saved.')
    }
    default:
      return answer('unsupported', 'This action is not supported.')
  }
}

/** The tool as it is now. One that is switched off or sends no grades any more is not heard. */
const senderOf = (ctx: Context, toolId: number) =>
  ctx.db
    .selectFrom('lti_tools')
    .selectAll()
    .where('id', '=', toolId)
    .where('version', '=', '1.1')
    .where('is_enabled', '=', true)
    .where('accepts_grades', '=', true)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()

/** The tool's own mark from 0 to 1, or an empty text when there is none. */
async function scoreOf(ctx: Context, { activityId, userId }: { activityId: number; userId: number }): Promise<string> {
  const grade = await ctx.db
    .selectFrom('grades')
    .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
    .select(['activity_points', 'max_points'])
    .where('activity_id', '=', activityId)
    .where('user_id', '=', userId)
    .executeTakeFirst()
  return grade?.activity_points == null ? '' : String(round(grade.activity_points / grade.max_points, 4))
}

function isSigned(header: string, body: Buffer, tool: Tool): boolean {
  if (!header.startsWith('OAuth ') || !tool.consumer_key || !tool.secret) return false
  const sent: Params = Object.fromEntries([...header.matchAll(/([a-z_]+)="([^"]*)"/gi)].map(([, name = '', value = '']) => [name.toLowerCase(), decoded(value)]))
  const { realm: _, oauth_signature: given = '', ...params } = sent
  const { oauth_timestamp: time = '', oauth_nonce: nonce = '' } = params
  return (
    same(tool.consumer_key, params.oauth_consumer_key ?? '') &&
    params.oauth_signature_method === 'HMAC-SHA1' &&
    /^\d{1,12}$/.test(time) &&
    Math.abs(Date.now() / 1000 - Number(time)) <= CLOCK &&
    same(createHash('sha1').update(body).digest('base64'), params.oauth_body_hash ?? '') &&
    same(signature('POST', at('/lti/outcomes'), params, decrypt(tool.secret)), given) &&
    // Last, so a forged request cannot use up a real nonce.
    nonce !== '' &&
    isNew(`lti nonce|${tool.id}|${createHash('sha1').update(nonce).digest('hex')}`, 3 * CLOCK)
  )
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Null when it is not XML. A document type is refused, too: that is how XML attacks start. */
function read(body: Buffer): Element | null {
  try {
    return parse(body.toString('utf8').replace(/^\ufeff/, ''))
  } catch {
    return null
  }
}

/** Tools choose a prefix of their own for the names, or none. */
const nameOf = ({ name }: Element): string => name.slice(name.indexOf(':') + 1)

const inside = (from: Element | null | undefined, ...names: string[]): Element | undefined =>
  names.reduce<Element | undefined>((at, name) => at?.children.find((child) => nameOf(child) === name), from ?? undefined)

type Result = 'success' | 'failure' | 'unsupported'

function reply(to: string, action: string, result: Result, text: string, score?: string): string {
  const answer =
    score !== undefined
      ? [tag('readResultResponse', [tag('result', [tag('resultScore', [tag('language', 'en'), tag('textString', score)])])])]
      : ['replaceResult', 'deleteResult'].includes(action)
        ? [tag(`${action}Response`)]
        : []
  const status = tag('imsx_statusInfo', [
    tag('imsx_codeMajor', result),
    tag('imsx_severity', 'status'),
    tag('imsx_description', text),
    tag('imsx_messageRefIdentifier', to.slice(0, 200).toWellFormed()),
    tag('imsx_operationRefIdentifier', action.slice(0, 50).toWellFormed()),
  ])
  const head = tag('imsx_POXResponseHeaderInfo', [tag('imsx_version', 'V1.0'), tag('imsx_messageIdentifier', randomUUID()), status])
  const envelope = tag('imsx_POXEnvelopeResponse', [tag('imsx_POXHeader', [head]), tag('imsx_POXBody', answer)], {
    xmlns: 'http://www.imsglobal.org/services/ltiv1p1/xsd/imsoms_v1p0',
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n${envelope}`
}
