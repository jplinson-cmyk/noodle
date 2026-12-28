import { z } from 'zod'
import { type RequestState, type RequestType, requestStates } from '../../../shared/accounts.ts'
import { newRequestForm } from '../../../shared/directory.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, site } from '../../rights/index.ts'
import { approveRequest, isAnswerable, openRequest, rejectRequest } from '../accounts/data-requests.ts'
import { accountsWith, type Person } from './accounts.ts'

/** Requests for a copy of data, or to be erased, as administrators answer them. The work itself is in the module accounts. */

const onlyId = z.object({ requestId: z.number().int().min(1) })
const typeOf = async (ctx: Context, id: number): Promise<RequestType> =>
  found(await ctx.db.selectFrom('data_requests').select('type').where('id', '=', id).executeTakeFirst()).type as RequestType

/** Somebody who has an account with this address now, or a message under the field. */
export async function personWith(ctx: Context, email: string): Promise<Person> {
  const [account] = await accountsWith(ctx, [email])
  return account && account.erased_at === null ? account : fieldErrors({ email: 'Nobody on this site uses this address.' })
}

export const requestsRouter = router({
  list: person
    .input(
      z.object({
        status: z
          .enum(Object.keys(requestStates) as [RequestState, ...RequestState[]])
          .nullable()
          .default(null)
          .catch(null),
        page: z.number().int().min(1).max(1_000_000).default(1),
      }),
    )
    .query(async ({ ctx, input: { status, page } }) => {
      allow(await site.manageSettings(ctx))
      const perPage = 30
      const matching = ctx.db.selectFrom('data_requests').$if(status !== null, (query) => query.where('data_requests.status', '=', status))
      const { total } = await matching.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const rows = await matching
        .innerJoin('users', 'users.id', 'data_requests.user_id')
        .leftJoin('users as asker', 'asker.id', 'data_requests.requested_by')
        .leftJoin('users as handler', 'handler.id', 'data_requests.handled_by')
        .select([
          'data_requests.id',
          'data_requests.type',
          'data_requests.status',
          'data_requests.note',
          'data_requests.created_at',
          'data_requests.user_id',
          'users.name',
          'asker.name as asker',
          'handler.name as handler',
        ])
        .select(isAnswerable().as('answerable'))
        .orderBy('data_requests.id', 'desc')
        .limit(perPage)
        .offset((page - 1) * perPage)
        .execute()
      return { requests: rows.map((row) => ({ ...row, type: row.type as RequestType, status: row.status as RequestState })), total, perPage }
    }),

  /** For somebody who asked by letter or phone. */
  add: person.input(newRequestForm).mutation(async ({ ctx, input: { email, ...request } }) => {
    allow(await site.manageSettings(ctx))
    await openRequest(ctx, (await personWith(ctx, email)).id, request)
  }),

  /** Also starts a copy again that failed or never finished. */
  approve: person.input(onlyId).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    const type = await typeOf(ctx, input.requestId)
    await approveRequest(ctx, input.requestId)
    return { type }
  }),

  reject: person.input(onlyId).mutation(async ({ ctx, input }) => {
    allow(await site.manageSettings(ctx))
    await typeOf(ctx, input.requestId)
    await rejectRequest(ctx, input.requestId)
  }),
})
