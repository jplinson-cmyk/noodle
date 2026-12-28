import type { Selectable } from 'kysely'
import { z } from 'zod'
import { cohortForm } from '../../../shared/directory.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { person, router } from '../../core/trpc.ts'
import type { DB } from '../../db/types.ts'
import { allow, cohort as rights } from '../../rights/index.ts'
import { sureOfAddress } from './accounts.ts'

/** Groups of people across the whole site, and the only writer of them. */

type Cohort = Selectable<DB['cohorts']>

export const cohortOf = async (ctx: Context, id: number): Promise<Cohort> => found(await ctx.db.selectFrom('cohorts').selectAll().where('id', '=', id).executeTakeFirst())
/** For a menu. */
export const cohortNames = (ctx: Context) => ctx.db.selectFrom('cohorts').select(['id', 'name']).orderBy('name').orderBy('id').execute()

const saveCohort = (ctx: Context, id: number | null, values: z.infer<typeof cohortForm>): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const saved = await (id === null
      ? ctx.db.insertInto('cohorts').values(values).returning('id').executeTakeFirst()
      : ctx.db
          .updateTable('cohorts')
          .set({ ...values, updated_at: new Date() })
          .where('id', '=', id)
          .returning('id')
          .executeTakeFirst()
    ).catch((error: { code?: string }) => (error.code === '23505' ? fieldErrors({ code: 'The cohort ID has already been taken.' }) : Promise.reject(error)))
    await audit(ctx, id === null ? 'cohort.created' : 'cohort.updated', { subject: ['cohort', found(saved).id], data: { name: values.name } })
  })

/** The people keep their accounts and their courses. */
const deleteCohort = (ctx: Context, { id, name }: Cohort): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { numDeletedRows } = await ctx.db.deleteFrom('cohort_members').where('cohort_id', '=', id).executeTakeFirstOrThrow()
    await ctx.db.deleteFrom('cohorts').where('id', '=', id).execute()
    await audit(ctx, 'cohort.deleted', { subject: ['cohort', id], data: { name, members: Number(numDeletedRows) } })
  })

/** Gives how many came in. Left out: who is in it already, erased accounts, and people who still have to confirm their address. */
export const addToCohort = (ctx: Context, cohortId: number, userIds: number[]): Promise<number> =>
  inTransaction(ctx, async (ctx) => {
    const { numInsertedOrUpdatedRows } = await ctx.db
      .insertInto('cohort_members')
      .columns(['cohort_id', 'user_id', 'added_by', 'created_at'])
      .expression((e) =>
        e
          .selectFrom('users')
          .select((e) => [e.val(cohortId).as('cohort_id'), 'users.id', e.val(ctx.user?.id ?? null).as('added_by'), e.val(new Date()).as('created_at')])
          .where('users.id', '=', oneOf(userIds))
          .where('users.erased_at', 'is', null)
          .where(sureOfAddress()),
      )
      .onConflict((member) => member.doNothing())
      .executeTakeFirstOrThrow()
    const added = Number(numInsertedOrUpdatedRows)
    if (added > 0) await audit(ctx, 'cohort.members_changed', { subject: ['cohort', cohortId], data: { added } })
    return added
  })

const removeFromCohort = (ctx: Context, cohortId: number, userIds: number[]): Promise<number> =>
  inTransaction(ctx, async (ctx) => {
    const { numDeletedRows } = await ctx.db.deleteFrom('cohort_members').where('cohort_id', '=', cohortId).where('user_id', '=', oneOf(userIds)).executeTakeFirstOrThrow()
    const removed = Number(numDeletedRows)
    if (removed > 0) await audit(ctx, 'cohort.members_changed', { subject: ['cohort', cohortId], data: { removed } })
    return removed
  })

const id = z.number().int().min(1)
const q = z.string().trim().max(100).default('')
const page = z.number().int().min(1).max(1_000_000).default(1)
const inCohort = z.object({ cohortId: id })
const some = inCohort.extend({ people: z.array(id).max(1000) })

export const cohortsRouter = router({
  list: person.input(z.object({ q, page })).query(async ({ ctx, input }) => {
    allow(await rights.viewAny(ctx))
    const perPage = 30
    const matching = ctx.db.selectFrom('cohorts').where((e) => e.or([contains<'cohorts'>('cohorts.name', input.q)(e), contains<'cohorts'>('cohorts.code', input.q)(e)]))
    const { total } = await matching.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
    const cohorts = await matching
      .select(['id', 'name', 'code', 'description', 'visible'])
      .select((e) => e.selectFrom('cohort_members').whereRef('cohort_id', '=', 'cohorts.id').select(e.fn.countAll<number>().as('size')).as('size'))
      .orderBy('name')
      .orderBy('id')
      .limit(perPage)
      .offset((input.page - 1) * perPage)
      .execute()
    return { cohorts: cohorts.map((cohort) => ({ ...cohort, size: cohort.size ?? 0 })), total, perPage }
  }),

  /** cohortId null: a new one. */
  save: person.input(z.object({ cohortId: id.nullable(), form: cohortForm })).mutation(async ({ ctx, input }) => {
    allow(await (input.cohortId === null ? rights.create(ctx) : rights.update(ctx)))
    await saveCohort(ctx, input.cohortId, input.form)
  }),

  remove: person.input(inCohort).mutation(async ({ ctx, input }) => {
    allow(await rights.delete(ctx))
    await deleteCohort(ctx, await cohortOf(ctx, input.cohortId))
  }),

  /** Who is in it, and who else could be. Each side has its own search and page. */
  members: person.input(inCohort.extend({ searchIn: q, searchOut: q, in: page, out: page })).query(async ({ ctx, input }) => {
    allow(await rights.update(ctx))
    const { id, name, description } = await cohortOf(ctx, input.cohortId)
    const perPage = 25
    const side = async (inside: boolean, search: string, page: number) => {
      const members = ctx.db.selectFrom('cohort_members').select('user_id').where('cohort_id', '=', id)
      const matching = ctx.db
        .selectFrom('users')
        .where('users.erased_at', 'is', null)
        .where((e) => e.or([contains<'users'>('users.name', search)(e), contains<'users'>('users.email', search)(e)]))
        .where('users.id', inside ? 'in' : 'not in', members)
        .$if(!inside, (query) => query.where('users.suspended_at', 'is', null).where(sureOfAddress()))
      const { total } = await matching.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
      const people = await matching
        .select(['id', 'name', 'email'])
        .orderBy('name')
        .orderBy('id')
        .limit(perPage)
        .offset((page - 1) * perPage)
        .execute()
      return { people, total, perPage }
    }
    return { name, description, inside: await side(true, input.searchIn, input.in), outside: await side(false, input.searchOut, input.out) }
  }),

  add: person.input(some).mutation(async ({ ctx, input }) => {
    allow(await rights.update(ctx))
    return addToCohort(ctx, (await cohortOf(ctx, input.cohortId)).id, input.people)
  }),

  take: person.input(some).mutation(async ({ ctx, input }) => {
    allow(await rights.update(ctx))
    return removeFromCohort(ctx, (await cohortOf(ctx, input.cohortId)).id, input.people)
  }),
})
