import { type Expression, type SqlBool, sql } from 'kysely'
import { type Context, inTransaction } from '../../core/context.ts'
import { found, refuse } from '../../core/errors.ts'
import { known } from '../../core/groups.ts'
import { notify } from '../../core/notify.ts'
import { settings } from '../../core/settings.ts'
import { enrolmentsOf, findCourse, me } from '../../rights/facts.ts'
import { managesSite, conversation as rights } from '../../rights/index.ts'

/** Who knows whom: contacts, requests and blocks. The only writer of contacts and blocked_users. Who may write is in rights/conversation.ts. */

/** For .where() on 'contacts': the pair of the reader and this person, whoever asked. */
const pair = (ctx: Context, otherId: number) => sql<SqlBool>`(contacts.user_id, contacts.contact_id) in ((${me(ctx)}, ${otherId}), (${otherId}, ${me(ctx)}))`

/** For .where() on 'users': contacts of the reader. */
const isContact = (ctx: Context) => sql<SqlBool>`exists (select from contacts where accepted_at is not null
  and (contacts.user_id, contacts.contact_id) in ((${me(ctx)}, users.id), (users.id, ${me(ctx)})))`

/** The same place: who the reader can find by name. Contacts, and the people they may know about in their courses. Only site staff find everybody. */
export async function findable(ctx: Context): Promise<Expression<SqlBool>> {
  const here = sql<SqlBool>`(users.id <> ${me(ctx)} and users.suspended_at is null and users.erased_at is null)`
  if (managesSite(ctx.user)) return here
  const students = await settings.get(ctx, 'students_see_participants')
  const enrolments = (await enrolmentsOf(ctx, me(ctx))).filter((enrolment) => enrolment.role !== 'student' || students)
  const courses = await Promise.all(enrolments.map((enrolment) => findCourse(ctx, enrolment.course_id)))
  const classmates = await known(
    ctx,
    courses.filter((course) => course?.is_published).filter((course) => course !== undefined),
  )
  return sql<SqlBool>`(${here} and (users.id in (select enrolments.user_id from enrolments where ${classmates}) or ${isContact(ctx)}))`
}

/** 404 when the reader does not know yet that this person is here, the same as for nobody, so names cannot be collected by number. */
export async function meet(ctx: Context, id: number): Promise<void> {
  found(
    await ctx.db
      .selectFrom('users')
      .select('id')
      .where('id', '=', id)
      .where(
        sql<SqlBool>`(users.id = ${me(ctx)} or ${await findable(ctx)}
          or exists (select from contacts where ${pair(ctx, id)})
          or exists (select from blocked_users where user_id = ${me(ctx)} and blocked_id = users.id)
          or exists (
            select from conversations c join messages m on m.conversation_id = c.id
            join conversation_members own on own.conversation_id = c.id and own.user_id = ${me(ctx)}
            join conversation_members them on them.conversation_id = c.id and them.user_id = users.id
            where c.type = 'private'))`,
      )
      .executeTakeFirst(),
  )
}

/** sent: they have not answered yet. received: they wait for the reader. */
export async function relationTo(ctx: Context, otherId: number): Promise<'none' | 'contact' | 'sent' | 'received'> {
  const row = await ctx.db
    .selectFrom('contacts')
    .select(['user_id', 'accepted_at'])
    .where(pair(ctx, otherId))
    // There are two rows when both asked at the same moment. Both have to see the same one.
    .orderBy('accepted_at', (order) => order.asc().nullsLast())
    .orderBy('id')
    .limit(1)
    .executeTakeFirst()
  if (!row) return 'none'
  if (row.accepted_at) return 'contact'
  return row.user_id === me(ctx) ? 'sent' : 'received'
}

const byName = (ctx: Context) => ctx.db.selectFrom('users').select(['users.id', 'users.name', 'users.avatar_file_id']).orderBy('users.name').orderBy('users.id')

export const contactsOf = (ctx: Context) => byName(ctx).where(isContact(ctx)).execute()

export const blockedBy = (ctx: Context) =>
  byName(ctx)
    .where('users.id', 'in', (e) => e.selectFrom('blocked_users').select('blocked_id').where('user_id', '=', me(ctx)))
    .execute()

/** For .where() on 'users': who waits for an answer of the reader. */
export const isAsking = (ctx: Context) => sql<SqlBool>`(users.suspended_at is null
  and exists (select from contacts where user_id = users.id and contact_id = ${me(ctx)} and accepted_at is null)
  and not exists (select from blocked_users where user_id = ${me(ctx)} and blocked_id = users.id))`

export const requestsTo = (ctx: Context) => byName(ctx).where(isAsking(ctx)).execute()

/** Both rows when both asked at the same moment, so nobody keeps a request from somebody who is a contact already. */
const accept = (ctx: Context, fromId: number) =>
  ctx.db.updateTable('contacts').set({ accepted_at: new Date(), updated_at: new Date() }).where(pair(ctx, fromId)).where('accepted_at', 'is', null).execute()

/** Asking somebody who already asked makes both contacts at once. Who blocked the reader is not told, and nothing says so. */
export const addContact = (ctx: Context, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    await meet(ctx, id)
    const relation = await relationTo(ctx, id)
    if (relation === 'received') await accept(ctx, id)
    if (relation !== 'none' || id === me(ctx)) return

    const added = await ctx.db
      .insertInto('contacts')
      .values({ user_id: me(ctx), contact_id: id })
      .onConflict((conflict) => conflict.columns(['user_id', 'contact_id']).doNothing())
      .returning('id')
      .executeTakeFirst()
    if (!added || (await rights.hasBlocked(ctx, id, me(ctx)))) return
    await notify(ctx, id, {
      type: 'message.contact_request',
      title: `${ctx.user?.name} wants to add you as a contact`,
      url: '/messages?view=requests',
      senderId: me(ctx),
      mail: { button: 'Answer the request' },
    })
  })

/** 404 for somebody who did not ask. */
export async function acceptContact(ctx: Context, id: number): Promise<void> {
  found(await ctx.db.selectFrom('users').select('id').where('id', '=', id).where(isAsking(ctx)).executeTakeFirst())
  await accept(ctx, id)
}

/** Declines a request, takes one back or removes a contact. The other person is not told. */
export async function removeContact(ctx: Context, id: number): Promise<void> {
  await meet(ctx, id)
  await ctx.db.deleteFrom('contacts').where(pair(ctx, id)).execute()
}

export const block = (ctx: Context, id: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    if (id === me(ctx)) refuse('You cannot block yourself.')
    await removeContact(ctx, id)
    await ctx.db
      .insertInto('blocked_users')
      .values({ user_id: me(ctx), blocked_id: id })
      .onConflict((conflict) => conflict.columns(['user_id', 'blocked_id']).doNothing())
      .execute()
  })

/** 404 for somebody who is not blocked. */
export async function unblock(ctx: Context, id: number): Promise<void> {
  found(await ctx.db.deleteFrom('blocked_users').where('user_id', '=', me(ctx)).where('blocked_id', '=', id).returning('id').executeTakeFirst())
}
