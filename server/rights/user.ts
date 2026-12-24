import type { Context } from '../core/context.ts'
import { type Answer, knownIf, yesIf } from './answer.ts'
import { me } from './facts.ts'
import { coursesSharedWith } from './people-links.ts'
import { isAdmin, managesSite } from './roles.ts'

export { manage as viewAny } from './site.ts'

type Person = { id: number; site_role: string }

/** Managers can create members only. */
export const create = async (ctx: Context, role: string): Promise<Answer> => yesIf(isAdmin(ctx.user) || (managesSite(ctx.user) && role === 'member'))

export const view = async (ctx: Context, person: { id: number }): Promise<Answer> => yesIf(managesSite(ctx.user) || person.id === me(ctx))

/** The profile page and picture: yourself, site staff, and people you may know about from a course with you. */
export const viewProfile = async (ctx: Context, person: { id: number }): Promise<Answer> =>
  knownIf(managesSite(ctx.user) || person.id === me(ctx) || (ctx.user !== null && (await coursesSharedWith(ctx, person.id)).length > 0))

export const update = async (ctx: Context, person: { id: number }): Promise<Answer> => yesIf(isAdmin(ctx.user) || person.id === me(ctx))

/** Never yourself, and never the last admin who can still sign in. */
const controls = async (ctx: Context, person: Person): Promise<Answer> =>
  yesIf(isAdmin(ctx.user) && person.id !== me(ctx) && (person.site_role !== 'admin' || (await hasOtherAdmin(ctx, person.id))))

export { controls as changeRole, controls as erase, controls as suspend }

const hasOtherAdmin = async (ctx: Context, personId: number): Promise<boolean> =>
  (await ctx.db
    .selectFrom('users')
    .select('id')
    .where('site_role', '=', 'admin')
    .where('suspended_at', 'is', null)
    .where('erased_at', 'is', null)
    .where('id', '!=', personId)
    .limit(1)
    .executeTakeFirst()) !== undefined

/** Ask for a new password, or switch off two-step sign-in. For your own account there is the settings page, which asks for your password. */
export const resetSignIn = async (ctx: Context, person: { id: number }): Promise<Answer> => yesIf(isAdmin(ctx.user) && person.id !== me(ctx))
