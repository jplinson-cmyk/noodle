import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { type Kit, makeKit, testPassword } from '../kit/index.ts'
import { openBrowser, wrong } from './browser.ts'

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest()
const url64 = (data: Buffer | string) => Buffer.from(data).toString('base64url')

/** What a phone or a security stick does. verified: it asked for a finger or a PIN. */
function makeKey({ origin = config.url.origin, verified = true } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x = '', y = '' } = publicKey.export({ format: 'jwk' })
  const id = randomBytes(16)
  let counter = 0
  const head = (flags: number) => {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(counter++)
    return Buffer.concat([sha256(new URL(origin).hostname), Buffer.from([flags | (verified ? 5 : 1)]), count])
  }
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  const base = { id: url64(id), rawId: url64(id), type: 'public-key', clientExtensionResults: {} } as const
  return {
    register({ challenge }: { challenge: string }): RegistrationResponseJSON {
      const key = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(y, 'base64url')])
      const data = Buffer.concat([head(0x40), Buffer.alloc(16), Buffer.from([0, id.length]), id, key])
      const attestation = Buffer.concat([Buffer.from('\xa3cfmtdnonegattStmt\xa0hauthData\x58', 'latin1'), Buffer.from([data.length]), data])
      return { ...base, response: { clientDataJSON: url64(client('webauthn.create', challenge)), attestationObject: url64(attestation), transports: ['internal'] } }
    },
    logIn({ challenge }: { challenge: string }): AuthenticationResponseJSON {
      const [data, about] = [head(0), client('webauthn.get', challenge)]
      const signature = sign('sha256', Buffer.concat([data, sha256(about)]), privateKey)
      return { ...base, response: { clientDataJSON: url64(about), authenticatorData: url64(data), signature: url64(signature) } }
    },
  }
}

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})
const refused = { email: 'This passkey does not work here. Log in with your password.' }

async function personWithKey() {
  const user = await t.make.user()
  const api = t.as(user).accounts
  const key = makeKey()
  await api.addPasskey({ name: 'My phone', response: key.register(await api.newPasskeyOptions()) })
  return { user, api, key }
}

test('somebody adds a passkey, logs in with it, and takes it away', async () => {
  const { user, api, key } = await personWithKey()
  const browser = openBrowser(t.db)
  const answer = key.logIn(await browser.ask((api) => api.passkeyOptions()))
  await browser.ask((api) => api.logInWithPasskey({ response: answer, remember: false }))
  expect(await browser.who()).toBe(user.id)

  const { passkeys } = await api.passkeys()
  expect(passkeys).toMatchObject([{ name: 'My phone', last_used_at: expect.any(Date) }])
  await api.removePasskey({ id: passkeys[0]?.id ?? 0 })
  const later = openBrowser(t.db)
  const again = key.logIn(await later.ask((api) => api.passkeyOptions()))
  expect(await wrong(later.ask((api) => api.logInWithPasskey({ response: again, remember: false })))).toEqual(refused)

  await t.jobs.all()
  expect((await t.mails()).map((mail) => mail.subject).toSorted()).toEqual(['A passkey was added', 'A passkey was removed'])
})

test('an answer counts once, and only for the question of this browser', async () => {
  const { key } = await personWithKey()
  const browser = openBrowser(t.db)
  const answer = key.logIn(await browser.ask((api) => api.passkeyOptions()))
  const use = (who: typeof browser, response = answer) => wrong(who.ask((api) => api.logInWithPasskey({ response, remember: false })))
  const thief = openBrowser(t.db)
  expect(await use(thief)).toEqual(refused)
  await thief.ask((api) => api.passkeyOptions())
  expect(await use(thief)).toEqual(refused)
  expect(await use(thief, key.logIn({ challenge: '' }))).toEqual(refused)
  expect(await use(browser)).toBe('ok')
  await browser.ask((api) => api.logOut())
  await browser.ask((api) => api.passkeyOptions())
  expect(await use(browser)).toEqual(refused)
  expect(await browser.who()).toBeNull()
})

test('a key of another site, without a PIN, or of a suspended person does not get in', async () => {
  const user = await t.make.user()
  const api = t.as(user).accounts
  for (const key of [makeKey({ origin: 'https://other.example' }), makeKey({ verified: false })]) {
    const response = key.register(await api.newPasskeyOptions())
    expect(await wrong(api.addPasskey({ name: 'Bad', response }))).toEqual({ name: 'This passkey could not be added. Try again.' })
  }
  const { user: other, key } = await personWithKey()
  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', other.id).execute()
  const browser = openBrowser(t.db)
  const response = key.logIn(await browser.ask((api) => api.passkeyOptions()))
  expect(await wrong(browser.ask((api) => api.logInWithPasskey({ response, remember: false })))).toEqual({ email: 'This account is suspended.' })
})

test('adding one asks for the password, and nobody takes away the key of somebody else', async () => {
  const { user, api } = await personWithKey()
  const browser = openBrowser(t.db)
  await browser.ask((api) => api.logIn({ email: user.email, password: testPassword, remember: false }))
  expect(await wrong(browser.ask((api) => api.newPasskeyOptions()))).toBe('FORBIDDEN')
  const { passkeys } = await api.passkeys()
  expect(await wrong(t.as(await t.make.administrator()).accounts.removePasskey({ id: passkeys[0]?.id ?? 0 }))).toBe('NOT_FOUND')
})
