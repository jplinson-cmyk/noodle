import { z } from 'zod'
import { giveRoleForm } from '../../../shared/directory.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, site, user as userRights } from '../../rights/index.ts'
import { changeRole, personOf } from './accounts.ts'
import { personWith } from './requests.ts'

/** Who runs the site. */
export const rolesRouter = router({
  staff: person.query(async ({ ctx }) => {
    allow(await site.manageSettings(ctx))
    const rows = await ctx.db
      .selectFrom('users')
      .select(['id', 'name', 'email', 'site_role', 'suspended_at', 'two_factor_confirmed_at'])
      .where('site_role', 'in', ['admin', 'manager'])
      .where('erased_at', 'is', null)
      .orderBy('name')
      .orderBy('id')
      .execute()
    const people = rows.map(({ suspended_at, two_factor_confirmed_at, ...row }) => ({ ...row, suspended: suspended_at !== null, twoStep: two_factor_confirmed_at !== null }))
    return { admin: people.filter((one) => one.site_role === 'admin'), manager: people.filter((one) => one.site_role === 'manager') }
  }),

  give: person.input(giveRoleForm).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const one = await personWith(ctx, input.email)
    allow(await userRights.changeRole(ctx, one))
    await changeRole(ctx, one, input.role)
  }),

  take: person.input(z.object({ userId: z.number().int().min(1) })).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const one = await personOf(ctx, input.userId)
    allow(await userRights.changeRole(ctx, one))
    await changeRole(ctx, one, 'member')
  }),
})
