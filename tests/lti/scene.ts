import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify'
import { afterAll, expect } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { config } from '../../server/config.ts'
import type { Activity } from '../../server/core/activities.ts'
import { encrypt } from '../../server/core/secret.ts'
import { READ, SCORE } from '../../server/modules/lti/launch.ts'
import { encode, type Params, signed } from '../../server/modules/lti/oauth1.ts'
import type { ActivityInput } from '../../shared/course.ts'
import type { LtiSettings } from '../../shared/lti.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

const { origin, host } = config.url
const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
/** The key of the tool, and one of somebody else. */
export const toolKey = keyPair()
export const strangeKey = keyPair()

export const SECRET = 'tool secret &+'
export const now = () => Math.floor(Date.now() / 1000)

let app: Promise<FastifyInstance> | undefined
afterAll(async () => (await app)?.close())

/** A course with a teacher and a student, tools of both versions, and what a tool does: read the form of the browser, sign, and send scores. */
export async function makeScene() {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Marine biology', code: 'MB1' })
  const section = await t.make.section({ course_id: course.id })
  const teacher = await t.make.teacher(course)
  const student = await t.make.student(course, { name: 'Ada van Dijk', email: 'ada@school.example' })

  const old = (values: Given<'lti_tools'> = {}) =>
    t.make.ltiTool({
      name: 'Quiz maker',
      url: 'https://tool.example/start?unit=1',
      version: '1.1',
      consumer_key: 'noodle',
      secret: encrypt(SECRET),
      accepts_grades: true,
      ...values,
    })
  const modern = (values: Given<'lti_tools'> = {}) =>
    t.make.ltiTool({
      ...{
        name: 'Lab',
        url: 'https://tool.example/start?unit=1',
        version: '1.3',
        login_url: 'https://tool.example/login',
        redirect_urls: ['https://tool.example/back'],
      },
      ...{ accepts_grades: true, public_key: toolKey.publicKey, shares_name: true, ...values },
    })

  /** Through the form of the activity, as a teacher does it. */
  const form = (tool: { id: number }, settings: Partial<LtiSettings>, given: Partial<ActivityInput>) => {
    const empty = { intro: null, grouping_id: null, opens_at: null, due_at: null, closes_at: null, expected_completion_at: null }
    return { title: 'Reefs', section_id: section.id, ...empty, ...given, settings: { lti_tool_id: tool.id, ...settings } }
  }
  const reload = ({ id }: { id: number }): Promise<Activity> => t.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
  const add = async (tool: { id: number }, settings: Partial<LtiSettings> = {}, given: Partial<ActivityInput> = {}) =>
    reload(await t.as(teacher).content.create({ courseId: course.id, type: 'lti', ...form(tool, settings, given) }))
  const edit = async (activity: Activity, settings: Partial<LtiSettings>, given: Partial<ActivityInput> = {}) => {
    const { values } = await t.as(teacher).content.editForm({ activityId: activity.id })
    await t.as(teacher).content.change({ activityId: activity.id, ...values, ...given, settings: { ...values.settings, ...settings } })
  }

  const launch = (user: Row<'users'> | null, activity: { id: number }) => t.http(user).get(`/activities/${activity.id}/launch`)

  /** Without a cookie, as another program sends it. */
  async function send(options: InjectOptions): Promise<LightMyRequestResponse> {
    app ??= buildApp(t.db)
    return (await app).inject({ ...options, headers: { host, ...options.headers } })
  }
  const sendForm = (url: string, fields: Params) =>
    send({ method: 'POST', url, headers: { origin: 'https://tool.example', 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(fields).toString() })

  type Outcome = { action?: string; score?: string; oauth?: Params; secret?: string; signedBody?: string; key?: string }
  /** Sends a signed Basic Outcomes request the way a tool does. */
  function outcome(sourcedId: string, { action = 'replaceResult', score = '0.8', oauth = {}, secret = SECRET, signedBody, key = 'noodle' }: Outcome = {}) {
    const result = action === 'replaceResult' ? `<result><resultScore><language>en</language><textString>${score}</textString></resultScore></result>` : ''
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><imsx_POXEnvelopeRequest xmlns="http://www.imsglobal.org/services/ltiv1p1/xsd/imsoms_v1p0">' +
      '<imsx_POXHeader><imsx_POXRequestHeaderInfo><imsx_version>V1.0</imsx_version><imsx_messageIdentifier>42</imsx_messageIdentifier></imsx_POXRequestHeaderInfo></imsx_POXHeader>' +
      `<imsx_POXBody><${action}Request><resultRecord><sourcedGUID><sourcedId>${sourcedId}</sourcedId></sourcedGUID>${result}</resultRecord></${action}Request></imsx_POXBody></imsx_POXEnvelopeRequest>`
    const hash = createHash('sha1')
      .update(signedBody ?? body)
      .digest('base64')
    const params = signed('POST', `${origin}/lti/outcomes`, { oauth_body_hash: hash, ...oauth }, key, secret)
    const authorization = `OAuth realm="",${Object.entries(params)
      .map(([name, value]) => `${encode(name)}="${encode(value)}"`)
      .join(',')}`
    return send({ method: 'POST', url: '/lti/outcomes', headers: { authorization, 'content-type': 'application/xml' }, payload: body })
  }

  /** Asks for a pass the way a tool does. */
  function askPass(
    tool: Row<'lti_tools'>,
    { claims = {}, fields = {}, key = toolKey.privateKey, alg = 'RS256' }: { claims?: object; fields?: Params; key?: string; alg?: string } = {},
  ) {
    const all = { iss: tool.client_id, sub: tool.client_id, aud: `${origin}/lti/token`, iat: now(), exp: now() + 300, jti: randomUUID(), ...claims }
    const body = [{ alg, typ: 'JWT' }, all].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
    const signature = alg === 'RS256' ? sign('RSA-SHA256', Buffer.from(body), key) : createHmac('sha256', toolKey.publicKey).update(body).digest()
    return sendForm('/lti/token', {
      grant_type: 'client_credentials',
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: `${body}.${signature.toString('base64url')}`,
      scope: `${READ} ${SCORE} https://other.example/scope`,
      ...fields,
    })
  }

  const update = (table: 'lti_tools' | 'activities', id: number, values: object) => t.db.updateTable(table).set(values).where('id', '=', id).execute()

  return {
    ...{ t, db: t.db, course, section, teacher, student, old, modern, form, add, edit, reload, launch, send, sendForm, outcome, askPass },
    set: (tool: { id: number }, values: Given<'lti_tools'>) => update('lti_tools', tool.id, values),
    change: (activity: { id: number }, values: Given<'activities'>) => update('activities', activity.id, values),
    async points(activity: { id: number }, user = student) {
      const grade = await t.db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .select('points')
        .where('activity_id', '=', activity.id)
        .where('user_id', '=', user.id)
        .executeTakeFirst()
      return grade?.points ?? null
    },
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** The address and the fields of the form that a page sends at once. */
export function formIn(answer: LightMyRequestResponse): { url: string; fields: Params } {
  expect([answer.statusCode, answer.statusCode === 200 ? '' : answer.body]).toEqual([200, ''])
  const text = (html = '') => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code))
  const fields = [...answer.body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(([, name, value]) => [text(name), text(value)])
  return { url: text(/<form[^>]+action="([^"]*)"/.exec(answer.body)?.[1]), fields: Object.fromEntries(fields) }
}

/** What stands in a signed message, without checking it. */
export const claimsIn = (message = ''): Record<string, any> => JSON.parse(Buffer.from(message.split('.')[1] ?? '', 'base64url').toString())

/** What the browser gets when something in the form is wrong. */
export const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields } })
