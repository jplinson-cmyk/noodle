import { createPublicKey, generateKeyPair, randomBytes, sign as signWith, verify } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { sql } from 'kysely'
import { config } from '../../config.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { decrypt, encrypt } from '../../core/secret.ts'

/** The key pair that proves an LTI 1.3 message comes from this site. Made on first use and kept encrypted, in the file where Noodle 1 kept it. */

type Pair = { kid: string; private: string }
type Claims = Record<string, unknown>

export async function sign(ctx: Context, claims: Claims): Promise<string> {
  const key = await pair(ctx)
  const body = [{ typ: 'JWT', alg: 'RS256', kid: key.kid }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
  return `${body}.${signWith('RSA-SHA256', Buffer.from(body), key.private).toString('base64url')}`
}

/** The public half, for tools to check with. */
export async function published(ctx: Context) {
  const key = await pair(ctx)
  const { n, e } = createPublicKey(key.private).export({ format: 'jwk' })
  return { keys: [{ kty: 'RSA', alg: 'RS256', use: 'sig', kid: key.kid, n, e }] }
}

/** What a tool signed with its own key, or null. Always RS256: a message must not choose a weaker way for itself. */
export function read(message: string, publicKey: string): Claims | null {
  const [head = '', claims = '', signature = ''] = message.split('.')
  if (json(head)?.alg !== 'RS256') return null
  return verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url')) ? json(claims) : null
}

/** Who a message says it is from, to find the key to check it with. Nothing is proved yet. */
export function issuerOf(message: string): string {
  const issuer = json(message.split('.')[1] ?? '')?.iss
  return typeof issuer === 'string' ? issuer : ''
}

/** Whether read() can check with this. */
export function isPublicKey(pem: string): boolean {
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----')) return false
  try {
    const key = createPublicKey(pem)
    return key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048
  } catch {
    return false
  }
}

function json(part: string): Claims | null {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    return value !== null && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

async function pair(ctx: Context): Promise<Pair> {
  const file = path.join(config.storage, 'lti', 'key')
  if (!existsSync(file)) {
    await inTransaction(ctx, async ({ db }) => {
      // Two first launches at once must not make two keys.
      await sql`select pg_advisory_xact_lock(hashtext('lti key'))`.execute(db)
      if (!existsSync(file)) await make(file)
    })
  }
  return JSON.parse(decrypt(await readFile(file, 'utf8')))
}

async function make(file: string): Promise<void> {
  const { privateKey } = await promisify(generateKeyPair)('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const made: Pair = { kid: randomBytes(8).toString('hex'), private: privateKey }
  await mkdir(path.dirname(file), { recursive: true })
  // Under another name first, so nobody ever reads half a key.
  await writeFile(`${file}.new`, encrypt(JSON.stringify(made)), { mode: 0o600 })
  await rename(`${file}.new`, file)
}
