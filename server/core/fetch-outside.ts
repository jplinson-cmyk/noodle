import { lookup } from 'node:dns/promises'
import { request as overHttp } from 'node:http'
import { request as overHttps } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { fieldErrors } from './errors.ts'

/** Networks that are not the internet: this computer, the network it stands in, the cloud it runs in. */
const inside = new BlockList()
for (const network of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.31.196.0/24',
  '192.52.193.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '192.175.48.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [address, bits] = network.split('/')
  inside.addSubnet(address as string, Number(bits))
}
/** Only IPv4: an IPv6 address can hide one of the addresses above in many ways. */
export const isPublic = (address: string): boolean => isIPv4(address) && !inside.check(address)

type Options = {
  /** More than this is refused. 2 MB unless said otherwise. */
  maxBytes?: number
  /** Where the form shows what is wrong with the address. */
  field?: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
}

/**
 * The only way to an address that a person typed. The server must not be tricked into reading its own network: only
 * public addresses, no redirects, and the connection goes to the very address that was checked.
 */
export async function fetchOutside(address: string, options: Options = {}): Promise<string> {
  const refuse = (why: string) => fieldErrors({ [options.field ?? 'url']: why })
  const url = URL.canParse(address.trim()) ? new URL(address.trim()) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || !['', '80', '443'].includes(url.port) || url.username || url.password) {
    return refuse('Use a web address that starts with https://')
  }
  const found = await lookup(url.hostname, { family: 4, all: true }).catch(() => [])
  const [first] = found
  // Every one of them, or a name could lead inside at the next try.
  if (!first || !found.every((one) => isPublic(one.address))) return refuse('This address could not be reached.')

  const answer = await ask(url, first.address, options).catch(() => null)
  if (answer === null) return refuse('This address could not be reached.')
  if (answer.status < 200 || answer.status > 299 || answer.text === null) return refuse('This address did not answer as expected.')
  return answer.text
}

/** Exported for its test, which has no public address to ask. */
export function ask(url: URL, ip: string, { maxBytes = 2 * 1024 * 1024, method = 'GET', headers = {}, body }: Options): Promise<{ status: number; text: string | null }> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? overHttps : overHttp)(
      url,
      {
        method,
        // Not unpacked, so the limit counts what arrives.
        headers: { ...headers, 'accept-encoding': 'identity', 'user-agent': 'Noodle', ...(body !== undefined && { 'content-length': Buffer.byteLength(body) }) },
        lookup: (_name, options, done) => (options.all ? done(null, [{ address: ip, family: 4 }]) : done(null, ip, 4)),
        agent: false,
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          size += part.length
          if (size <= maxBytes) return parts.push(part)
          resolve({ status: response.statusCode ?? 0, text: null })
          request.destroy()
        })
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }))
        response.on('error', reject)
      },
    )
    request.on('error', reject)
    request.end(body)
  })
}
