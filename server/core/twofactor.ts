import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { renderSVG } from 'uqr'

/** Codes of an authenticator app (RFC 6238): six digits, a new one every 30 seconds. */

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const period = 30

/** 32 letters, as the apps want it. Keep it encrypted. */
export const newSecret = (): string => Array.from(randomBytes(32), (byte) => letters[byte % 32]).join('')

function bytesOf(secret: string): Buffer {
  const bits = [...secret.toUpperCase().replace(/[^A-Z2-7]/g, '')].map((letter) => letters.indexOf(letter).toString(2).padStart(5, '0')).join('')
  return Buffer.from(bits.match(/.{8}/g)?.map((byte) => Number.parseInt(byte, 2)) ?? [])
}

export function codeAt(secret: string, moment = Date.now()): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(moment / 1000 / period)))
  const hash = createHmac('sha1', bytesOf(secret)).update(counter).digest()
  const start = (hash.at(-1) ?? 0) & 15
  return String((hash.readUInt32BE(start) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** The code of now, or of half a minute earlier or later: clocks differ. Whoever asks makes sure that a code works only once. */
export const isRightCode = (secret: string, code: string): boolean => [0, -1, 1].some((steps) => codeAt(secret, Date.now() + steps * period * 1000) === code)

/** How long a code can be right, so how long to remember that it was used. */
export const codeSeconds = 3 * period

/** A picture for the camera of the phone. The site and the address are what the app shows. */
export function qrCode(secret: string, site: string, email: string): string {
  const label = `${encodeURIComponent(site)}:${encodeURIComponent(email)}`
  return renderSVG(`otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(site)}&algorithm=SHA1&digits=6&period=${period}`)
}

const signs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
const word = (length: number) => Array.from({ length }, () => signs[randomInt(signs.length)]).join('')
/** For when the phone is lost. Each one works once. */
export const newRecoveryCode = (): string => `${word(10)}-${word(10)}`
export const newRecoveryCodes = (): string[] => Array.from({ length: 8 }, newRecoveryCode)
