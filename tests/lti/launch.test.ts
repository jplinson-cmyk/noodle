import { createPublicKey, verify, type webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { baseString, type Params, signature } from '../../server/modules/lti/oauth1.ts'
import { personId } from '../../server/modules/lti/seal.ts'
import { startSwitch } from '../../server/rights/index.ts'
import { claimsIn, formIn, makeScene, type Scene, SECRET } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const lti = 'https://purl.imsglobal.org/spec/lti/claim/'

test('the signature follows the published example', () => {
  // The example of the OAuth Core 1.0 specification, appendix A.5.
  const params = {
    file: 'vacation.jpg',
    oauth_consumer_key: 'dpf43f3p2l4k3l03',
    oauth_token: 'nnch734d00sl2jdk',
    oauth_nonce: 'kllo9940pd9333jh',
    oauth_timestamp: '1191242096',
    oauth_signature_method: 'HMAC-SHA1',
    oauth_version: '1.0',
  }
  const url = 'http://PHOTOS.example.net:80/photos?size=original'
  expect(baseString('get', url, params)).toBe(
    'GET&http%3A%2F%2Fphotos.example.net%2Fphotos&file%3Dvacation.jpg%26oauth_consumer_key%3Ddpf43f3p2l4k3l03%26oauth_nonce%3Dkllo9940pd9333jh%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D1191242096%26oauth_token%3Dnnch734d00sl2jdk%26oauth_version%3D1.0%26size%3Doriginal',
  )
  // Names that start the same, a name twice, an empty value, another port and signs that encodeURIComponent leaves alone.
  expect(baseString('POST', 'https://tool.example:8443?a=2&a=1&a.b=&c=x+y', { 'a-b': "!'()*" })).toBe(
    'POST&https%3A%2F%2Ftool.example%3A8443%2F&a%3D1%26a%3D2%26a-b%3D%2521%2527%2528%2529%252A%26a.b%3D%26c%3Dx%2520y',
  )
})

test('an LTI 1.1 launch is signed and shares only what is allowed', async () => {
  const tool = await s.old({ url: 'https://TOOL.example/start?unit=1', custom_params: 'level=1\nTheme Name=sea\nnothing' })
  const activity = await s.add(tool, { custom_params: 'Level=2' }, { intro: 'About <b>reefs</b>\n\nand "more"' })

  const answer = await s.launch(s.student, activity)
  expect(answer.headers).toMatchObject({
    'cache-control': 'no-store',
    'content-security-policy': expect.stringMatching(/default-src 'none'; script-src 'sha256-.+='; form-action https: http:/),
  })
  expect(answer.body).toContain('<noscript><button type="submit">Open Reefs</button></noscript>')
  expect(answer.body).not.toContain('tool secret')
  const { url, fields } = formIn(answer)
  const { oauth_signature, ...params } = fields
  expect(url).toBe('https://tool.example/start?unit=1')
  expect(oauth_signature).toBe(signature('POST', url, params, SECRET))
  expect(fields).toMatchObject({
    lti_message_type: 'basic-lti-launch-request',
    lti_version: 'LTI-1p0',
    roles: 'Learner',
    custom_level: '2',
    custom_theme_name: 'sea',
    context_title: 'Marine biology',
    context_label: 'MB1',
    resource_link_id: String(activity.id),
    resource_link_description: 'About reefs and "more"',
    launch_presentation_document_target: 'iframe',
    launch_presentation_return_url: `${config.url.origin}/activities/${activity.id}`,
    lis_outcome_service_url: `${config.url.origin}/lti/outcomes`,
    tool_consumer_instance_guid: 'localhost',
  })
  expect(JSON.stringify(fields)).not.toMatch(/Ada|ada@|tool secret/)

  await s.set(tool, { shares_name: true, shares_email: true })
  const named = formIn(await s.launch(s.student, activity)).fields
  expect(named).toMatchObject({
    lis_person_name_full: 'Ada van Dijk',
    lis_person_name_given: 'Ada',
    lis_person_name_family: 'van Dijk',
    lis_person_contact_email_primary: 'ada@school.example',
    user_id: fields.user_id,
  })

  const staff = formIn(await s.launch(s.teacher, activity)).fields
  expect(staff.roles).toBe('Instructor')
  expect(staff).not.toHaveProperty('lis_result_sourcedid')
  expect(staff.user_id).not.toBe(fields.user_id)
  const assistant = formIn(await s.launch(await s.t.make.assistant(s.course), activity)).fields
  expect(assistant.roles).toBe('urn:lti:role:ims/lis/TeachingAssistant')
})

test('tools keep the people they know from Noodle 1', () => {
  // Worked out with another program: HMAC-SHA256 of "lti-person:3.7" with the key as it stands in .env, as Noodle 1 did.
  expect(config.keys[0]).toBe('base64:b25seSBmb3IgdGVzdHNvbmx5IGZvciB0ZXN0c29ubHk=')
  expect([personId(3, 7), personId(4, 7)]).toEqual(['ee7c0300548e99ccff9cfa8c416b3781e9ecf4ef', '8f94e4852fc7988eae27cb3d3ff124172187d254'])
})

/** What the tool asks for in the second step. */
const question = (start: Params) => ({
  scope: 'openid',
  response_type: 'id_token',
  response_mode: 'form_post',
  prompt: 'none',
  nonce: 'n-1',
  state: 's"1',
  client_id: start.client_id ?? '',
  redirect_uri: 'https://tool.example/back',
  login_hint: start.login_hint ?? '',
  lti_message_hint: start.lti_message_hint ?? '',
})
const ask = (fields: Params | [string, string][]) => s.send({ url: `/lti/auth?${new URLSearchParams(fields)}`, headers: { accept: 'text/html' } })

test('an LTI 1.3 launch', async () => {
  const tool = await s.modern()
  const activity = await s.add(tool, { custom_params: 'chapter=3' })
  const { url, fields: start } = formIn(await s.launch(s.student, activity))
  expect(url).toBe('https://tool.example/login')
  expect(start).toMatchObject({ iss: config.url.origin, client_id: tool.client_id, target_link_uri: 'https://tool.example/start?unit=1', lti_deployment_id: '1' })

  // The tool sends the browser back, and our cookie may be missing.
  const asked = question(start)
  const back = formIn(await ask(asked))
  expect([back.url, back.fields.state]).toEqual(['https://tool.example/back', 's"1'])
  expect(formIn(await s.sendForm('/lti/auth', asked)).url).toBe('https://tool.example/back')

  // Check the message the way a tool does, with the published key.
  const [head = '', body = '', signature = ''] = (back.fields.id_token ?? '').split('.')
  const { keys } = (await s.send({ url: '/lti/keys' })).json() as { keys: (webcrypto.JsonWebKey & { kid: string })[] }
  expect(Object.keys(keys[0] ?? {}).sort()).toEqual(['alg', 'e', 'kid', 'kty', 'n', 'use'])
  expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'RS256', kid: keys[0]?.kid })
  const key = createPublicKey({ key: keys[0] as webcrypto.JsonWebKey, format: 'jwk' })
  expect(verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))).toBe(true)

  const claims = claimsIn(back.fields.id_token)
  expect(claims).toMatchObject({
    iss: config.url.origin,
    aud: tool.client_id,
    sub: personId(tool.id, s.student.id),
    nonce: 'n-1',
    name: 'Ada van Dijk',
    exp: claims.iat + 300,
    [`${lti}message_type`]: 'LtiResourceLinkRequest',
    [`${lti}version`]: '1.3.0',
    [`${lti}custom`]: { chapter: '3' },
    [`${lti}roles`]: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'],
    [`${lti}context`]: { id: String(s.course.id), label: 'MB1', title: 'Marine biology' },
    'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint': { lineitem: `${config.url.origin}/lti/grades/${activity.id}` },
  })
  expect(claims).not.toHaveProperty('email')

  // Anything that is not as registered is refused.
  const wrong: [string, string][] = [
    ['redirect_uri', 'https://evil.example/back'],
    ['client_id', 'other'],
    ['login_hint', 'x'],
    ['nonce', ''],
    ['response_mode', 'query'],
    ['scope', 'openid email'],
  ]
  for (const [name, value] of wrong) expect([name, (await ask({ ...asked, [name]: value })).statusCode]).toEqual([name, 400])
  // The same name twice is no text.
  expect((await ask([...Object.entries(asked), ['redirect_uri', 'https://tool.example/back']])).statusCode).toBe(400)

  await s.change(activity, { is_visible: false })
  expect((await ask(asked)).statusCode).toBe(404)
  await s.change(activity, { is_visible: true })
  await s.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', s.student.id).execute()
  expect((await ask(asked)).statusCode).toBe(404)
  await s.db.updateTable('users').set({ suspended_at: null }).where('id', '=', s.student.id).execute()
  expect((await ask(asked)).statusCode).toBe(200)
  await s.t.at(new Date(Date.now() + 6 * 60_000))
  const late = await ask(asked)
  expect(late.statusCode).toBe(400)
  expect(late.body).toContain('This link has expired. Go back to the course and open the activity again.')
})

test('a hint opens only the activity and the tool it was made for', async () => {
  const [tool, other] = [await s.modern(), await s.modern({ name: 'Other' })]
  const activity = await s.add(tool)
  const asked = question(formIn(await s.launch(s.student, activity)).fields)
  await s.edit(activity, { lti_tool_id: other.id })
  for (const client_id of [tool.client_id, other.client_id]) expect((await ask({ ...asked, client_id })).statusCode).toBe(400)
  await s.set(other, { is_enabled: false })
  expect((await ask(asked)).statusCode).toBe(404)
})

test('a teacher who tries out the student role is a student for the tool, too', async () => {
  const activity = await s.add(await s.modern())
  const roles = async () => claimsIn(formIn(await ask(question(formIn(await s.launch(s.teacher, activity)).fields))).fields.id_token)[`${lti}roles`]
  expect(await roles()).toEqual([expect.stringMatching(/#Instructor$/)])
  await startSwitch(await s.t.ctxOf(s.teacher), s.course, 'student')
  expect(await roles()).toEqual([expect.stringMatching(/#Learner$/)])
})

test('the private key is kept encrypted, stays the same, and is made once', async () => {
  const all = await Promise.all(Array.from({ length: 5 }, async () => (await s.send({ url: '/lti/keys' })).json().keys[0].kid))
  expect(new Set(all).size).toBe(1)
  expect(readFileSync(`${config.storage}/lti/key`, 'utf8')).not.toContain('PRIVATE KEY')
  expect((await s.send({ url: '/lti/keys' })).json().keys[0].kid).toBe(all[0])
})

test('only people who see the activity can launch', async () => {
  const activity = await s.add(await s.old())
  const people = await s.t.everybody(s.course)
  const all = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await people.expectRights((_, person) => s.launch(person, activity), all)
  await s.change(activity, { is_visible: false })
  await people.expectRights((_, person) => s.launch(person, activity), { ...all, student: 404, otherStudent: 404 })

  const page = await s.t.make.page({ course_id: s.course.id })
  for (const id of [page.id, 999_999, 1e15]) expect((await s.launch(s.teacher, { id })).statusCode).toBe(404)
})

test('an address that no longer fits its tool opens the start page of the tool', async () => {
  const tool = await s.old()
  const activity = await s.add(tool, { url: 'https://tool.example/unit/2' })
  const address = async () => formIn(await s.launch(s.student, activity)).url
  expect(await address()).toBe('https://tool.example/unit/2')
  const strange = [
    'https://evil.example/unit/2',
    'http://tool.example/unit/2',
    'https://tool.example:8443/',
    'https://evil.example\\@tool.example/',
    'javascript://tool.example/%0aalert(1)',
  ]
  for (const url of strange) {
    await s.db.updateTable('lti_activities').set({ url }).where('activity_id', '=', activity.id).execute()
    expect([url, await address()]).toEqual([url, 'https://tool.example/start?unit=1'])
  }
})
