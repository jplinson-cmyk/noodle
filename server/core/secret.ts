import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from '../config.ts'

function readKey(text: string): Buffer {
  const key = text.startsWith('base64:') ? Buffer.from(text.slice(7), 'base64') : Buffer.from(text)
  if (key.length !== 32) throw new Error('APP_KEY in .env has to be 32 bytes. Copy it from the .env file of the old site, or see .env.example.')
  return key
}

let keys: Buffer[] | undefined
function allKeys(): Buffer[] {
  if (config.keys.length === 0) throw new Error('APP_KEY is missing in .env. .env.example says how to make one.')
  keys ??= config.keys.map(readKey)
  return keys
}

/** The key of this site, for a stamp that nobody else can make: createHmac('sha256', appKey()). */
export const appKey = (): Buffer => allKeys()[0] as Buffer

/** For what has to be read again, such as an enrolment key. A password is hashed instead. */
export function encrypt(text: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', appKey(), iv)
  const value = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `v2:${Buffer.concat([iv, cipher.getAuthTag(), value]).toString('base64url')}`
}

/** Throws when the text was changed or made with another key. Also reads what Noodle 1 wrote. */
export function decrypt(text: string): string {
  for (const key of allKeys()) {
    const value = text.startsWith('v2:') ? open(key, text.slice(3)) : openOld(key, text)
    if (value !== null) return value
  }
  throw new Error('A secret could not be read. Is APP_KEY in .env still the key of this site?')
}

function open(key: Buffer, text: string): string | null {
  const all = Buffer.from(text, 'base64url')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12), { authTagLength: 16 })
    decipher.setAuthTag(all.subarray(12, 28))
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** The form of Noodle 1: base64 of {iv, value, mac}, AES-256-CBC with an HMAC over both. */
function openOld(key: Buffer, text: string): string | null {
  try {
    const { iv, value, mac } = JSON.parse(Buffer.from(text, 'base64').toString('utf8'))
    const right = createHmac('sha256', key)
      .update(iv + value)
      .digest()
    const given = Buffer.from(String(mac), 'hex')
    if (given.length !== right.length || !timingSafeEqual(given, right)) return null
    const decipher = createDecipheriv('aes-256-cbc', key, Buffer.from(iv, 'base64'))
    return unwrapped(Buffer.concat([decipher.update(Buffer.from(value, 'base64')), decipher.final()]))
  } catch {
    return null
  }
}

/** The two-step secrets were stored as PHP writes a text: s:4:"text"; with its length in bytes. */
function unwrapped(plain: Buffer): string {
  const text = plain.toString('utf8')
  const start = /^s:(\d+):"/.exec(text)
  if (!start) return text
  const inside = plain.subarray(start[0].length, -2)
  return inside.length === Number(start[1]) && text.endsWith('";') ? inside.toString('utf8') : text
}
