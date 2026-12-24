import { sql } from 'kysely'
import type { Context, PersonContext } from '../../core/context.ts'
import type { Step } from '../../core/module.ts'
import type { User } from '../../core/session.ts'
import { settings } from '../../core/settings.ts'
import { enrolmentsOf } from '../../rights/facts.ts'
import { managesSite } from '../../rights/roles.ts'
import { pendingPolicies } from './policies.ts'

/** Whether the rule of the site asks this person for two-step sign-in. */
export async function requiresTwoStep(ctx: Context, user: Pick<User, 'id' | 'site_role'>): Promise<boolean> {
  const rule = await settings.get(ctx, 'two_factor_policy')
  if (rule !== 'staff') return rule === 'everyone'
  return managesSite(user) || (await enrolmentsOf(ctx, user.id)).some((enrolment) => enrolment.role !== 'student')
}

/** What the person who is logged in has to do before they can use the site. One query for most people. */
export async function nextStep(ctx: PersonContext): Promise<Step | null> {
  const { user } = ctx
  // Confirming the address needs no old password. Until there is a new one nothing else is open: a stranger with the old
  // one could put another address on the account.
  if (user.email_verified_at === null) return { url: '/email/verify', proof: user.must_change_password }
  if (user.must_change_password) return { url: '/account/password', proof: true }
  if (user.two_factor_confirmed_at === null && (await requiresTwoStep(ctx, user))) return { url: '/account/two-step', proof: true }

  const left = await ctx.db
    .selectNoFrom((e) => [
      e.exists(pendingPolicies(ctx, user.id).select('policies.id').where('policies.optional', '=', false)).as('policies'),
      e.exists(missingDetails(ctx, user.id)).as('details'),
    ])
    .executeTakeFirstOrThrow()
  if (left.policies) return { url: '/policies/agree' }
  return left.details ? { url: '/account/details' } : null
}

/** Required fields this person can fill in themselves and has not. */
const missingDetails = (ctx: Context, userId: number) =>
  ctx.db
    .selectFrom('profile_fields')
    .select('profile_fields.id')
    .where('required', '=', true)
    .where('locked', '=', false)
    .where('visibility', '!=', 'hidden')
    .where(sql<boolean>`not exists (select 1 from profile_values where profile_field_id = profile_fields.id and user_id = ${userId})`)
