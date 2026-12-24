import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Context } from '../../server/core/context.ts'
import { identify, startSession } from '../../server/core/session.ts'
import type { Db } from '../../server/db/client.ts'

export type Person = { id: number }

/** The cookies of one browser. Every call for the same person in a test comes from the same one. */
export type Browser = { cookies: Record<string, string>; ready: Promise<unknown> }

export const agent = 'Mozilla/5.0 (tests)'

/** What a request and its reply are to the program, as far as sessions need them. */
function webOf(browser: Browser): NonNullable<Context['web']> {
  const reply = {
    setCookie: (name: string, value: string) => void Object.assign(browser.cookies, { [name]: value }),
    clearCookie: (name: string) => void delete browser.cookies[name],
    header: () => reply,
  }
  const request = { cookies: { ...browser.cookies }, headers: { 'user-agent': agent }, protocol: 'http', hostname: 'localhost', ip: '192.0.2.1' }
  return { request: request as unknown as FastifyRequest, reply: reply as unknown as FastifyReply }
}

const contextOf = (db: Db, browser: Browser): Context => ({ db, user: null, session: null, ip: '192.0.2.1', memo: new Map(), web: webOf(browser) })

/** A browser in which this person is logged in, without a password. */
export function openBrowser(db: Db, user: Person | null): Browser {
  const browser: Browser = { cookies: {}, ready: Promise.resolve() }
  // Somebody who has just typed their password, as after a log in.
  if (user) browser.ready = startSession(contextOf(db, browser), user.id, { confirmed_at: Date.now() })
  return browser
}

/** The context of one new request from this browser. */
export async function contextFor(db: Db, browser: Browser): Promise<Context> {
  await browser.ready
  return identify(contextOf(db, browser))
}
