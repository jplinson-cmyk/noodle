import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import type { Activity } from '../../server/core/activities.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { encrypt } from '../../server/core/secret.ts'
import { READ, SCORE } from '../../server/modules/lti/launch.ts'
import { personId, resultId } from '../../server/modules/lti/seal.ts'
import { formIn, makeScene, now, type Scene, strangeKey, toolKey } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const seconds = (count: number) => new Date(Date.now() + count * 1000)
const grades = () => s.db.selectFrom('grades').selectAll().execute()

test('an LTI 1.1 tool sends a score back', async () => {
  const activity = await s.add(await s.old(), { max_points: 20 })
  const id = formIn(await s.launch(s.student, activity)).fields.lis_result_sourcedid ?? ''

  const saved = await s.outcome(id)
  expect([saved.statusCode, saved.headers['content-type']]).toEqual([200, 'application/xml'])
  expect(saved.body).toMatch(/<imsx_codeMajor>success<[\s\S]+<imsx_messageRefIdentifier>42<[\s\S]+<replaceResultResponse><\/replaceResultResponse>/)
  expect(await s.points(activity)).toBe(16)
  expect((await s.outcome(id, { action: 'readResult' })).body).toContain('<textString>0.8</textString>')
  for (const score of ['1.2', '-0.1', '', 'NaN', '0x1', 'Infinity'])
    expect([score, (await s.outcome(id, { score })).body]).toEqual([score, expect.stringContaining('The score must be between 0 and 1.')])
  expect(await s.points(activity)).toBe(16)
  expect((await s.outcome(id, { action: 'deleteResult' })).body).toContain('success')
  expect(await s.points(activity)).toBeNull()
  expect((await s.outcome(id, { action: 'readResult' })).body).toContain('<textString></textString>')
  expect((await s.outcome(id, { action: 'inventResult' })).body).toContain('unsupported')
})

test('forged and repeated scores are refused', async () => {
  const tool = await s.old()
  const activity = await s.add(tool)
  const id = resultId(activity.id, tool.id, s.student.id)
  const [other] = [await s.old({ name: 'Other', secret: encrypt('other') })]

  const forged = [
    s.outcome(id, { secret: 'guess' }),
    s.outcome(id, { key: 'guess' }),
    s.outcome(id, { signedBody: 'another body' }),
    s.outcome(id, { oauth: { oauth_timestamp: String(now() - 3600) } }),
    s.outcome(id, { oauth: { oauth_nonce: '' } }),
    s.outcome(id, { oauth: { oauth_signature_method: 'PLAINTEXT' } }),
    s.outcome(`${id.slice(0, -1)}x`),
    s.outcome(resultId(activity.id, tool.id, s.teacher.id).replace(/^(\d+\.\d+)\.\d+/, `$1.${s.student.id}`)),
    // Another tool cannot write here, not even with its own valid signature.
    s.outcome(id, { secret: 'other' }),
    s.send({ method: 'POST', url: '/lti/outcomes' }),
    s.send({ method: 'POST', url: '/lti/outcomes', payload: '<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a>&b;</a>' }),
    s.send({ method: 'POST', url: '/lti/outcomes', payload: Buffer.from('\ufeff<!DOCTYPE a []><a/>', 'utf16le') }),
  ]
  const answers = await Promise.all(forged)
  expect(answers.map((answer) => answer.statusCode)).toEqual(answers.map(() => 401))
  // One answer for every reason, and never what is right.
  expect(new Set(answers.map((answer) => /<imsx_description>(.*)</.exec(answer.body)?.[1]))).toEqual(new Set(['The request could not be verified.']))
  expect(answers.map((answer) => answer.body).join('')).not.toMatch(/secret|guess|noodle/)
  expect((await s.outcome(resultId(activity.id, other.id, s.student.id), { secret: 'other' })).body).toContain('This student no longer takes part.')
  expect(await grades()).toEqual([])
  expect((await s.send({ method: 'POST', url: '/lti/outcomes', payload: 'x'.repeat(100_001) })).statusCode).toBe(413)

  expect((await s.outcome(id, { oauth: { oauth_nonce: 'once' } })).statusCode).toBe(200)
  expect((await s.outcome(id, { score: '0.1', oauth: { oauth_nonce: 'once' } })).statusCode).toBe(401)
  expect(await s.points(activity)).toBe(80)

  for (const off of [{ accepts_grades: false }, { is_enabled: false }, { version: '1.3' }, { deleted_at: new Date() }]) {
    await s.set(tool, off)
    expect([off, (await s.outcome(id)).statusCode]).toEqual([off, 401])
    await s.set(tool, { accepts_grades: true, is_enabled: true, version: '1.1', deleted_at: null })
  }
  await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', s.student.id).execute()
  const gone = await s.outcome(id, { score: '0.1' })
  expect([gone.statusCode, gone.body]).toEqual([200, expect.stringContaining('failure')])
  expect(await s.points(activity)).toBe(80)
})

/** A tool with a pass, and the way it sends scores to one activity. */
async function connected(activity: Activity, tool: Awaited<ReturnType<Scene['modern']>>) {
  const answer = await s.askPass(tool)
  expect([answer.statusCode, answer.headers['cache-control']]).toEqual([200, 'no-store'])
  expect(answer.json()).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: `${READ} ${SCORE}` })
  const pass: string = answer.json().access_token
  const send = async (score: object = {}, token = pass, id: number | string = activity.id) => {
    const whole = {
      userId: personId(tool.id, s.student.id),
      timestamp: new Date().toISOString(),
      scoreGiven: 4,
      scoreMaximum: 5,
      activityProgress: 'Completed',
      gradingProgress: 'FullyGraded',
      ...score,
    }
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/vnd.ims.lis.v1.score+json' }
    return s.send({ method: 'POST', url: `/lti/grades/${id}/scores`, headers, payload: JSON.stringify(whole) })
  }
  const read = (token = pass, id: number | string = activity.id) => s.send({ url: `/lti/grades/${id}`, headers: { authorization: `Bearer ${token}` } })
  return { pass, send, read }
}

test('an LTI 1.3 tool sends scores back', async () => {
  const tool = await s.modern()
  const activity = await s.add(tool, { max_points: 20 })
  const { pass, send, read } = await connected(activity, tool)
  const status = async (score: object = {}, token?: string) => (await send(score, token)).statusCode

  const item = await read()
  expect(item.headers['content-type']).toContain('application/vnd.ims.lis.v2.lineitem+json')
  expect(item.json()).toEqual({ id: `${config.url.origin}/lti/grades/${activity.id}`, label: 'Reefs', scoreMaximum: 20, resourceLinkId: String(activity.id) })

  expect(await status({ gradingProgress: 'PendingManual' })).toBe(200)
  expect(await s.points(activity)).toBeNull()
  expect(await status({ comment: ' <b>Good</b>\0 \ud800' })).toBe(200)
  expect(await grades()).toMatchObject([{ points: 16, feedback: 'Good \ufffd', graded_by: null }])

  // Late mail does not undo a newer score, and extra points stop at the maximum.
  expect((await send({ timestamp: seconds(-60).toISOString(), scoreGiven: 1 })).json()).toEqual({ error: 'newer_score_exists' })
  expect(await status({ timestamp: seconds(60).toISOString(), scoreGiven: 6 })).toBe(200)
  expect(await s.points(activity)).toBe(20)

  await s.t.at(seconds(120))
  for (const userId of ['nobody', personId(tool.id, s.teacher.id)]) expect(await status({ userId })).toBe(404)
  const wrong = [
    { scoreGiven: -1 },
    { scoreGiven: '4' },
    { scoreMaximum: 0 },
    { scoreMaximum: null },
    { timestamp: 'soon' },
    { timestamp: '2026-99-99T00:00:00Z' },
    { timestamp: undefined },
    { userId: 7 },
    { gradingProgress: null },
  ]
  for (const one of wrong) expect([one, await status(one)]).toEqual([one, 400])
  const notJson = { method: 'POST', url: `/lti/grades/${activity.id}/scores`, headers: { authorization: `Bearer ${pass}` } } as const
  for (const payload of ['', 'null', '[]', '{"scoreGiven":']) expect((await s.send({ ...notJson, payload })).statusCode).toBe(400)
  expect(await s.points(activity)).toBe(20)
  expect(await status({ scoreGiven: null, scoreMaximum: null })).toBe(200)
  expect(await s.points(activity)).toBeNull()

  // The pass is only for this tool's activities, for what was asked, and for an hour.
  const other = await s.add(await s.modern({ name: 'Other' }))
  for (const id of [other.id, 999_999, 1e14]) expect([(await read(pass, id)).statusCode, (await send({}, pass, id)).statusCode]).toEqual([404, 404])
  expect((await read(pass, '9'.repeat(30))).statusCode).toBe(404)
  expect(await status({}, (await s.askPass(tool, { fields: { scope: READ } })).json().access_token)).toBe(403)
  expect(await status({}, 'nonsense')).toBe(401)
  // The hint of a launch is sealed by us, too, and still no pass.
  expect(await status({}, formIn(await s.launch(s.student, activity)).fields.login_hint)).toBe(401)
  await s.set(tool, { accepts_grades: false })
  expect(await status()).toBe(401)
  await s.set(tool, { accepts_grades: true })
  await s.t.at(seconds(2 * 3600))
  expect(await status()).toBe(401)
  expect(await s.points(activity)).toBeNull()
})

test('of two scores at the same moment the newest stays', async () => {
  const tool = await s.modern()
  const activity = await s.add(tool)
  const { send } = await connected(activity, tool)
  const scores = [5, 1, 4, 2, 3].map((place) => send({ timestamp: seconds(place).toISOString(), scoreGiven: place }))
  const codes = (await Promise.all(scores)).map((answer) => answer.statusCode)
  expect([codes[0], codes.every((code) => [200, 409].includes(code))]).toEqual([200, true])
  expect(await s.points(activity)).toBe(100)
})

test('what somebody typed in the gradebook stays, and the score of the tool comes back when it is cleared', async () => {
  const tool = await s.modern()
  const activity = await s.add(tool)
  const { send } = await connected(activity, tool)
  const item = await gradebook.itemFor(s.t.ctx, activity)
  await gradebook.record(s.t.ctx, item, s.student.id, 55, { markerId: s.teacher.id, source: 'gradebook' })
  expect((await send()).statusCode).toBe(200)
  expect(await s.points(activity)).toBe(55)
  await gradebook.record(s.t.ctx, item, s.student.id, null, { markerId: s.teacher.id, source: 'gradebook' })
  expect(await s.points(activity)).toBe(80)
})

test('a score finishes an activity that has to be passed', async () => {
  const tool = await s.modern()
  await s.db.updateTable('courses').set({ completion_enabled: true }).where('id', '=', s.course.id).execute()
  const activity = await s.add(tool, { pass_points: 50 }, { completion_rule: 'passed' })
  const { send } = await connected(activity, tool)
  const done = async () => (await s.db.selectFrom('activity_completions').select('user_id').where('activity_id', '=', activity.id).execute()).length
  await send({ scoreGiven: 1 })
  expect(await done()).toBe(0)
  await send({ timestamp: seconds(1).toISOString(), scoreGiven: 4 })
  expect(await done()).toBe(1)
})

test('a pass for scores needs the key of the tool', async () => {
  const tool = await s.modern()
  const { privateKey } = strangeKey
  const refused: Parameters<Scene['askPass']>[1][] = [
    { key: privateKey },
    // A public key is no secret, so it must not work as one.
    { alg: 'HS256' },
    { fields: { client_assertion: 'a.b' } },
    { fields: { client_assertion: '' } },
    { fields: { grant_type: 'password' } },
    { fields: { client_assertion_type: 'other' } },
    { claims: { aud: 'https://other.example/token' } },
    { claims: { sub: 'other' } },
    { claims: { iss: 'other' } },
    { claims: { iss: 'a\0b' } },
    { claims: { exp: now() - 3600 } },
    { claims: { exp: now() + 86_400 } },
    { claims: { exp: 'later' } },
    { claims: { iat: now() + 3600 } },
    { claims: { jti: '' } },
  ]
  for (const one of refused) expect([one, (await s.askPass(tool, one)).statusCode]).toEqual([one, 401])
  expect((await s.askPass(tool, { fields: { scope: 'other' } })).json()).toEqual({ error: 'invalid_scope' })
  expect((await s.askPass(tool, { claims: { aud: ['https://other.example', `${config.url.origin}/lti/token`] } })).statusCode).toBe(200)
  expect((await s.askPass(tool, { claims: { jti: 'once' } })).statusCode).toBe(200)
  expect((await s.askPass(tool, { claims: { jti: 'once' } })).statusCode).toBe(401)
  for (const off of [{ is_enabled: false }, { public_key: null }, { public_key: strangeKey.publicKey }]) {
    await s.set(tool, off)
    expect((await s.askPass(tool)).statusCode).toBe(401)
    await s.set(tool, { is_enabled: true, public_key: toolKey.publicKey })
  }
  expect((await s.askPass(tool)).statusCode).toBe(200)
})

test('a tool that asks too much has to wait', async () => {
  const answers = await Promise.all(Array.from({ length: 301 }, () => s.send({ method: 'POST', url: '/lti/token' })))
  expect(answers.filter((answer) => answer.statusCode === 429)).toHaveLength(1)
})
