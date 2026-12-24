import { TRPCError } from '@trpc/server'
import { getHTTPStatusCodeFromError } from '@trpc/server/http'
import { expect } from 'vitest'
import type { Db } from '../../server/db/client.ts'
import type { Api } from './api.ts'
import type { Make, Row } from './make.ts'

/** From the one who may do least to the one who may do most. expectRights() asks in this order, so a change that is allowed comes last. */
export const roles = ['guest', 'stranger', 'student', 'otherStudent', 'assistant', 'teacher', 'manager', 'administrator'] as const
export type Role = (typeof roles)[number]

/** ok; login: nobody is logged in (401); 403: may see it, not do it; 404; 409: not now; 400 and 422: something in the form is wrong. */
export type Outcome = 'ok' | 'login' | 400 | 403 | 404 | 409 | 422 | 429

type Call = (api: Api, person: Row<'users'> | null, role: Role) => unknown

export type Everybody = Record<Exclude<Role, 'guest'>, Row<'users'>> & {
  guest: null
  /** Of `student` and `assistant`. */
  group: Row<'groups'>
  /** Of `otherStudent`. */
  otherGroup: Row<'groups'>
  /** Does the call once for everybody and compares the whole table at once. The call may also give back an answer of t.http(). */
  expectRights: (call: Call, expected: Record<Role, Outcome>) => Promise<void>
}

/** One person of every kind, in a course where separate groups are forced, so that the assistant reaches one group only. */
export async function everybody(db: Db, make: Make, as: (person: Row<'users'> | null) => Api, course: { id: number }): Promise<Everybody> {
  const forced = { group_mode: 'separate', group_mode_forced: true }
  await db.updateTable('courses').set(forced).where('id', '=', course.id).execute()
  Object.assign(course, forced)

  const people = {
    guest: null,
    stranger: await make.user({ name: 'Sam Stranger' }),
    student: await make.student(course, { name: 'Stella Student' }),
    otherStudent: await make.student(course, { name: 'Otto Otherstudent' }),
    assistant: await make.assistant(course, { name: 'Asta Assistant' }),
    teacher: await make.teacher(course, { name: 'Theo Teacher' }),
    manager: await make.manager({ name: 'Mia Manager' }),
    administrator: await make.administrator({ name: 'Ada Administrator' }),
  }
  const group = await make.groupOf(course, [people.student, people.assistant], { name: 'Group A' })
  const otherGroup = await make.groupOf(course, [people.otherStudent], { name: 'Group B' })

  return {
    ...people,
    group,
    otherGroup,
    async expectRights(call, expected) {
      const found: Partial<Record<Role, Outcome | string>> = {}
      for (const role of roles) found[role] = await outcomeOf(role, () => call(as(people[role]), people[role], role))
      expect(found).toEqual(expected)
    },
  }
}

const known = (status: number): Outcome => (status === 401 ? 'login' : (status as Outcome))

async function outcomeOf(role: Role, call: () => unknown): Promise<Outcome> {
  try {
    const answer = (await call()) as { statusCode?: unknown; headers?: { location?: unknown } } | undefined
    if (typeof answer?.statusCode !== 'number' || !answer.headers) return 'ok'
    if (String(answer.headers.location ?? '').startsWith('/login')) return 'login'
    return answer.statusCode < 400 ? 'ok' : known(answer.statusCode)
  } catch (error) {
    const status = error instanceof TRPCError ? getHTTPStatusCodeFromError(error) : 500
    if (status >= 500) throw new Error(`For ${role} it broke: ${error instanceof Error ? error.message : error}`, { cause: error })
    return known(status)
  }
}
