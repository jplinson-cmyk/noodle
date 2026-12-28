import { createHmac, randomBytes } from 'node:crypto'

/** The HMAC-SHA1 signature that LTI 1.1 uses (RFC 5849, without a token). */

export type Params = Record<string, string>

/** encodeURIComponent leaves five signs alone that the standard encodes. */
export const encode = (text: string): string => encodeURIComponent(text.toWellFormed()).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)

/** Everything a signed form needs. */
export function signed(method: string, url: string, params: Params, key: string, secret: string): Params {
  const all = {
    oauth_version: '1.0',
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_consumer_key: key,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_callback: 'about:blank',
    ...params,
  }
  return { ...all, oauth_signature: signature(method, url, all, secret) }
}

export const signature = (method: string, url: string, params: Params, secret: string): string =>
  createHmac('sha1', `${encode(secret)}&`)
    .update(baseString(method, url, params))
    .digest('base64')

export function baseString(method: string, url: string, params: Params): string {
  // Writes the host in small letters and leaves out the usual port.
  const { protocol, host, pathname, searchParams } = new URL(url)
  const pairs = [...searchParams, ...Object.entries(params)].map(([name, value]) => [encode(name), encode(value)] as const)
  // By name, then by value. "=" sorts after "-", "." and digits, so the two halves are compared apart.
  pairs.sort(([name, value], [otherName, other]) => (name === otherName ? compare(value, other) : compare(name, otherName)))
  return [method.toUpperCase(), `${protocol}//${host}${pathname}`, pairs.map((pair) => pair.join('=')).join('&')].map(encode).join('&')
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
