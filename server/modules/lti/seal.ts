import { createHmac, timingSafeEqual } from 'node:crypto'
import type { z } from 'zod'
import { config } from '../../config.ts'
import { hit, waitFor } from '../../core/limits.ts'
import { appKey, decrypt, encrypt } from '../../core/secret.ts'

/** What only this site can have written, and still knows when a tool sends it back. */

export const same = (a: string, b: string): boolean => {
  const [one, other] = [Buffer.from(a), Buffer.from(b)]
  return one.length === other.length && timingSafeEqual(one, other)
}

/** With the text of the key as it stands in .env, as Noodle 1 did: another way would make everybody a new person for their tools. */
const stamp = (purpose: string, value: string): string =>
  createHmac('sha256', config.keys[0] ?? appKey())
    .update(`lti-${purpose}:${value}`)
    .digest('hex')
    .slice(0, 40)

/** The same for one tool every time, and different for each tool, so tools cannot compare notes. */
export const personId = (toolId: number, userId: number): string => stamp('person', `${toolId}.${userId}`)

/** Says which student a returned score is for. Short, because many tools keep it in a small field. */
export function resultId(activityId: number, toolId: number, userId: number): string {
  const id = `${activityId}.${toolId}.${userId}`
  return `${id}.${stamp('result', id)}`
}

export function readResultId(value: string): { activityId: number; toolId: number; userId: number } | null {
  const [, id, activityId, toolId, userId, given] = /^((\d{1,15})\.(\d{1,15})\.(\d{1,15}))\.([0-9a-f]{40})$/.exec(value) ?? []
  return id && given && same(stamp('result', id), given) ? { activityId: Number(activityId), toolId: Number(toolId), userId: Number(userId) } : null
}

/** For a tool to keep and bring back, readable only here. */
export const seal = (data: object, seconds: number): string => encrypt(JSON.stringify({ ...data, until: Date.now() + seconds * 1000 }))

/** Null when it is not ours, is something else of ours, or is too old. */
export function unseal<Data>(shape: z.ZodType<Data>, text: string): Data | null {
  try {
    const data = JSON.parse(decrypt(text))
    return data.until >= Date.now() ? shape.parse(data) : null
  } catch {
    return null
  }
}

/**
 * True the first time only.
 * shortcut: remembered in the memory of this program, so after a restart a request of the last minutes works once more. It moves to the
 * database together with core/limits.ts.
 */
export function isNew(key: string, seconds: number): boolean {
  if (waitFor(key, 1) > 0) return false
  hit(key, seconds)
  return true
}
