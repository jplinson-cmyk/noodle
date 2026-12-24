import { type Selectable, sql } from 'kysely'
import type { z } from 'zod'
import type { agreeForm } from '../../../shared/accounts.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import type { DB } from '../../db/client.ts'

/** The only writer of site policies and agreements. */

export type Policy = Selectable<DB['policies']>
const shown = ['id', 'title', 'type', 'summary', 'body', 'optional', 'version', 'updated_at'] as const

/** A query: the active policies whose current version this person has not agreed to. */
export const pendingPolicies = (ctx: Context, userId: number) =>
  ctx.db
    .selectFrom('policies')
    .where('policies.status', '=', 'active')
    .where(sql<boolean>`not exists (select 1 from policy_agreements a where a.policy_id = policies.id and a.version = policies.version and a.user_id = ${userId})`)

export const listPending = (ctx: PersonContext) => pendingPolicies(ctx, ctx.user.id).select(shown).orderBy('optional').orderBy('id').execute()

/** The active policies this person, or a visitor, may read. */
export function readablePolicies(ctx: Context) {
  const query = ctx.db.selectFrom('policies').select(shown).where('status', '=', 'active').orderBy('id')
  return ctx.user ? query : query.where('audience', '=', 'everyone')
}
export const hasPolicies = async (ctx: Context): Promise<boolean> => (await readablePolicies(ctx).clearSelect().select('id').limit(1).executeTakeFirst()) !== undefined
export const findReadable = async (ctx: Context, id: number) => found(await readablePolicies(ctx).where('id', '=', id).executeTakeFirst())

export async function agree(ctx: PersonContext, { versions, agreed }: z.infer<typeof agreeForm>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const pending = await listPending(ctx)
    // Agreeing counts for what was on the screen, not for a text that came a moment later.
    if (pending.some((policy) => versions[policy.id] !== policy.version)) fieldErrors({ agreed: 'A policy has just changed. Please read it again.' })
    if (pending.some((policy) => !policy.optional && !agreed.includes(policy.id))) fieldErrors({ agreed: 'Tick every policy that is not optional.' })

    for (const { id, title, version } of pending.filter((policy) => agreed.includes(policy.id))) {
      const { numInsertedOrUpdatedRows } = await ctx.db
        .insertInto('policy_agreements')
        .values({ policy_id: id, version, user_id: ctx.user.id, agreed_at: new Date() })
        .onConflict((same) => same.doNothing())
        .executeTakeFirst()
      if (numInsertedOrUpdatedRows) await audit(ctx, 'policy.agreed', { subject: ['policy', id], data: { title, version } })
    }
  })
}

export type PolicyValues = Pick<Policy, 'title' | 'type' | 'summary' | 'body' | 'optional' | 'status' | 'audience'>

/** For an administrator. A new version asks everyone to agree again; agreements to the old one are kept. Null: a new policy. */
export const savePolicy = (ctx: Context, id: number | null, values: PolicyValues, newVersion = false): Promise<Policy> =>
  inTransaction(ctx, async (ctx) => {
    const policy =
      id === null
        ? await ctx.db.insertInto('policies').values(values).returningAll().executeTakeFirstOrThrow()
        : found(
            await ctx.db
              .updateTable('policies')
              .set((e) => ({ ...values, updated_at: new Date(), ...(newVersion && { version: e('version', '+', 1) }) }))
              .where('id', '=', id)
              .returningAll()
              .executeTakeFirst(),
          )
    const { title, status, version } = policy
    await audit(ctx, id === null ? 'policy.created' : 'policy.updated', { subject: ['policy', policy.id], data: { title, status, version } })
    return policy
  })

/** For an administrator. Not once anybody agreed, because agreements are a record that has to stay. */
export const deletePolicy = (ctx: Context, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { title } = found(await ctx.db.selectFrom('policies').select('title').where('id', '=', id).forUpdate().executeTakeFirst())
    if (await ctx.db.selectFrom('policy_agreements').select('id').where('policy_id', '=', id).limit(1).executeTakeFirst()) {
      fieldErrors({ policy: `People agreed to ${title}, so it is kept as a record. Switch it off instead.` })
    }
    await audit(ctx, 'policy.deleted', { subject: ['policy', id], data: { title } })
    await ctx.db.deleteFrom('policies').where('id', '=', id).execute()
  })
