import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import { z } from 'zod'
import type { RequestState, RequestType, requestForm } from '../../../shared/accounts.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import { onDisk, sendFile } from '../../core/files.ts'
import { contextOf, numberIn } from '../../core/http.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { notify } from '../../core/notify.ts'
import { demandOpenSite, demandPerson, demandProof } from '../../core/visit.ts'
import { allow } from '../../rights/answer.ts'
import { minutesAgo } from '../../rights/facts.ts'
import * as rights from '../../rights/user.ts'
import { eraseAccount } from './erase.ts'
import { writeExport } from './export.ts'

/** The only writer of data requests. */

/** How long a finished copy can be downloaded. */
export const keptDays = 7
/** Longer than the job may run. After this it is lost, for example because the worker was stopped. */
const stalledMinutes = 15

/** For site staff too, who ask for somebody else: ask rights/user.view first. */
export const openRequest = (ctx: PersonContext, personId: number, { type, note }: z.infer<typeof requestForm>): Promise<number> =>
  inTransaction(ctx, async (ctx) => {
    // Two clicks at the same moment wait for each other here.
    await ctx.db.selectFrom('users').select('id').where('id', '=', personId).forUpdate().execute()
    const open = await ctx.db
      .selectFrom('data_requests')
      .select('id')
      .where('user_id', '=', personId)
      .where('type', '=', type)
      .where('status', 'in', ['pending', 'processing'])
      .limit(1)
      .executeTakeFirst()
    if (open) fieldErrors({ type: 'This request is already waiting for an answer.' })
    const { id } = await ctx.db
      .insertInto('data_requests')
      .values({ user_id: personId, type, requested_by: ctx.user.id, note, status: 'pending' })
      .returning('id')
      .executeTakeFirstOrThrow()
    await audit(ctx, 'data_request.created', { subject: ['data_request', id], data: { type } })
    return id
  })

/** A condition on data_requests: an administrator can answer it, or answer it again. */
export const isAnswerable = () =>
  sql<boolean>`(data_requests.status in ('pending', 'failed') or (data_requests.status = 'processing' and data_requests.updated_at < ${minutesAgo(stalledMinutes)}))`

/** Only one of two administrators who click at the same moment gets the request. */
const take = (ctx: PersonContext, id: number, status: 'processing' | 'rejected') =>
  ctx.db
    .updateTable('data_requests')
    .set({ status, handled_by: ctx.user.id, completed_at: status === 'rejected' ? new Date() : null, updated_at: new Date() })
    .where('id', '=', id)
    .where(isAnswerable())
    .returning(['user_id', 'type'])
    .executeTakeFirst()

/** For an administrator (rights/site.manage). Also starts a copy again that failed or never finished. */
export const approveRequest = (ctx: PersonContext, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const request = await take(ctx, id, 'processing')
    if (!request) return
    await audit(ctx, 'data_request.approved', { subject: ['data_request', id], data: { type: request.type } })
    if (request.type === 'export') return void (await enqueue(ctx, 'accounts.export', { requestId: id }))
    allow(await rights.erase(ctx, await ctx.db.selectFrom('users').select(['id', 'site_role']).where('id', '=', request.user_id).executeTakeFirstOrThrow()))
    await eraseAccount(ctx, request.user_id)
    await close(ctx, id, { status: 'complete' })
  })

/** For an administrator (rights/site.manage). */
export const rejectRequest = (ctx: PersonContext, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const request = await take(ctx, id, 'rejected')
    if (request) await audit(ctx, 'data_request.rejected', { subject: ['data_request', id], data: { type: request.type } })
  })

/** False when somebody rejected it, or a second try finished it, in the meantime. */
async function close(ctx: Context, id: number, result: { status: 'complete' | 'failed'; path?: string }): Promise<boolean> {
  const now = new Date()
  const { numUpdatedRows } = await ctx.db
    .updateTable('data_requests')
    .set({ ...result, completed_at: now, updated_at: now })
    .where('id', '=', id)
    .where('status', '=', 'processing')
    .executeTakeFirst()
  return numUpdatedRows > 0n
}

/** Puts what one person gave this site into a ZIP. */
export const exportJob = defineJob({
  name: 'accounts.export',
  data: z.object({ requestId: z.number() }),
  tries: 1,
  async run(ctx, { requestId }) {
    const request = await ctx.db
      .selectFrom('data_requests')
      .innerJoin('users', 'users.id', 'data_requests.user_id')
      .select('data_requests.user_id')
      .where('data_requests.id', '=', requestId)
      .where('data_requests.status', '=', 'processing')
      .where('users.erased_at', 'is', null)
      .executeTakeFirst()
    if (!request) return

    const path = `exports/${randomBytes(20).toString('hex')}.zip`
    let finished = false
    try {
      await writeExport(ctx, request.user_id, onDisk(path))
      finished = await close(ctx, requestId, { status: 'complete', path })
    } finally {
      if (!finished) await rm(onDisk(path), { force: true })
    }
    if (!finished) return
    await notify(ctx, request.user_id, {
      type: 'account.data_ready',
      title: 'The copy of your data is ready',
      url: '/account/data',
      mail: { lines: [`You asked for a copy of your personal data. You can download it for ${keptDays} days.`], button: 'Open your data' },
    })
  },
  failed: (ctx, { requestId }) => close(ctx, requestId, { status: 'failed' }),
})

/** Deletes copies that are too old to download. */
export const expireJob = defineJob({
  name: 'accounts.expire-exports',
  every: '50 3 * * *',
  async run(ctx) {
    const old = await ctx.db
      .selectFrom('data_requests')
      .select(['id', 'path'])
      .where('status', '=', 'complete')
      .where('path', 'is not', null)
      .where('completed_at', '<', minutesAgo(keptDays * 24 * 60))
      .execute()
    for (const { id, path } of old) {
      await rm(onDisk(path as string), { force: true })
      await ctx.db.updateTable('data_requests').set({ status: 'expired', path: null, updated_at: new Date() }).where('id', '=', id).execute()
    }
  },
})

export async function myRequests(ctx: PersonContext) {
  const rows = await ctx.db
    .selectFrom('data_requests')
    .select(['id', 'type', 'status', 'created_at', 'completed_at', 'path'])
    .where('user_id', '=', ctx.user.id)
    .orderBy('id', 'desc')
    .execute()
  return rows.map(({ path, type, status, ...row }) => ({
    ...row,
    type: type as RequestType,
    status: status as RequestState,
    /** Where the copy can be downloaded, or null. */
    url: type === 'export' && status === 'complete' && path !== null ? `/account/data/${row.id}` : null,
  }))
}

/** Only the person the data is about gets it, not even an administrator: it holds their private files and messages. */
export function serveExports(app: FastifyInstance): void {
  app.get('/account/data/:id', async (request, reply) => {
    const ctx = await contextOf(request, reply)
    await demandOpenSite(ctx)
    demandPerson(ctx)
    await demandProof(ctx)
    const copy = await ctx.db
      .selectFrom('data_requests')
      .select(['id', 'path', 'completed_at'])
      .where('id', '=', numberIn(request))
      .where('user_id', '=', ctx.user.id)
      .where('type', '=', 'export')
      .where('status', '=', 'complete')
      .executeTakeFirst()
    if (!copy?.path || !copy.completed_at) return missing()
    await audit(ctx, 'data_request.downloaded', { subject: ['data_request', copy.id] })
    const name = `my-data-${copy.completed_at.toISOString().slice(0, 10)}.zip`
    return sendFile(reply, { path: copy.path, name, mime: 'application/zip' }, { cache: 'private, no-store' })
  })
}
