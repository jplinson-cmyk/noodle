import { type SqlBool, sql } from 'kysely'
import { z } from 'zod'
import { type policyAudiences, policyForm, type policyStates, type policyTypes } from '../../../shared/directory.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { contains } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, site } from '../../rights/index.ts'
import { deletePolicy, type Policy, savePolicy } from '../accounts/policies.ts'

/** Site policies as administrators see them. Agreeing, and every change, is in the module accounts. */

const onlyId = z.object({ policyId: z.number().int().min(1) })
const policyOf = async (ctx: Context, id: number): Promise<Policy> => found(await ctx.db.selectFrom('policies').selectAll().where('id', '=', id).executeTakeFirst())

/** How many people agreed to the current version. */
const agreedTo = async (ctx: Context, { id, version }: Policy): Promise<number> =>
  (
    await ctx.db
      .selectFrom('policy_agreements')
      .select((e) => e.fn.countAll<number>().as('count'))
      .where('policy_id', '=', id)
      .where('version', '=', version)
      .executeTakeFirstOrThrow()
  ).count

const known = ({ type, audience, status }: Pick<Policy, 'type' | 'audience' | 'status'>) => ({
  type: type as keyof typeof policyTypes,
  audience: audience as keyof typeof policyAudiences,
  status: status as keyof typeof policyStates,
})

export const policiesRouter = router({
  list: person.query(async ({ ctx }) => {
    allow(await site.manageSettings(ctx))
    const rows = await ctx.db
      .selectFrom('policies')
      .leftJoin('policy_agreements as a', 'a.policy_id', 'policies.id')
      .select(['policies.id', 'policies.title', 'policies.type', 'policies.audience', 'policies.status', 'policies.version', 'policies.optional'])
      .select((e) => [e.fn.count<number>('a.id').as('everAgreed'), e.fn.count<number>('a.id').filterWhereRef('a.version', '=', 'policies.version').as('agreed')])
      .groupBy('policies.id')
      .orderBy('policies.id')
      .execute()
    return rows.map((row) => ({ ...row, ...known(row) }))
  }),

  /** For the form. */
  get: person.input(onlyId).query(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const policy = await policyOf(ctx, input.policyId)
    const { title, summary, body, optional } = policy
    return { agreed: await agreedTo(ctx, policy), values: { title, summary: summary ?? '', body, optional, minor: false, ...known(policy) } }
  }),

  /** policyId null: a new one. Says whether everybody is asked again. */
  save: person.input(z.object({ policyId: z.number().int().min(1).nullable(), form: policyForm })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const { minor, ...values } = input.form
    const before = input.policyId === null ? null : await policyOf(ctx, input.policyId)
    // The form trims its texts. One from before that has to count as the same, or everybody is asked again for a space.
    const changed = before !== null && (before.body.trim() !== values.body || (before.summary?.trim() || null) !== values.summary)
    const askAgain = changed && !minor && (await agreedTo(ctx, before)) > 0
    await savePolicy(ctx, input.policyId, values, askAgain)
    return { askAgain }
  }),

  switch: person.input(onlyId.extend({ on: z.boolean() })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const { id, title, type, summary, body, optional, audience } = await policyOf(ctx, input.policyId)
    await savePolicy(ctx, id, { title, type, summary, body, optional, audience, status: input.on ? 'active' : 'inactive' })
  }),

  remove: person.input(onlyId).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    await deletePolicy(ctx, input.policyId)
  }),

  /** show: who agreed, the latest first, or who still has to agree to the current version. */
  agreements: person
    .input(
      onlyId.extend({
        q: z.string().trim().max(100).default(''),
        show: z.enum(['agreed', 'missing']).default('agreed').catch('agreed'),
        page: z.number().int().min(1).max(1_000_000).default(1),
      }),
    )
    .query(async ({ ctx, input }) => {
      allow(await site.manageSettings(ctx))
      const { id, title, version } = await policyOf(ctx, input.policyId)
      const perPage = 50
      const matching = ctx.db.selectFrom('users').where((e) => e.or([contains<'users'>('users.name', input.q)(e), contains<'users'>('users.email', input.q)(e)]))
      const agreed = matching.innerJoin('policy_agreements as a', 'a.user_id', 'users.id').where('a.policy_id', '=', id)
      const missing = matching
        .where('users.erased_at', 'is', null)
        .where('users.suspended_at', 'is', null)
        .where(sql<SqlBool>`not exists (select from policy_agreements a where a.policy_id = ${id} and a.version = ${version} and a.user_id = users.id)`)

      const { total } = await (input.show === 'agreed' ? agreed : missing).select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const from = (input.page - 1) * perPage
      const people =
        input.show === 'agreed'
          ? await agreed
              .select(['a.id as key', 'users.id', 'users.name', 'users.email', 'a.version', 'a.agreed_at'])
              .orderBy('a.agreed_at', 'desc')
              .orderBy('a.id', 'desc')
              .limit(perPage)
              .offset(from)
              .execute()
          : (await missing.select(['users.id', 'users.name', 'users.email']).orderBy('users.name').orderBy('users.id').limit(perPage).offset(from).execute()).map((one) => ({
              ...one,
              key: one.id,
              version: null,
              agreed_at: null,
            }))
      return { title, version, people, total, perPage }
    }),
})
