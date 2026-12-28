import { type RawBuilder, type SqlBool, sql } from 'kysely'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { hit, waitFor } from '../../core/limits.ts'
import { notify } from '../../core/notify.ts'
import { preferences } from '../../core/preferences.ts'
import { settings } from '../../core/settings.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { me } from '../../rights/facts.ts'
import { allow, isYes, conversation as rights, user as userRights } from '../../rights/index.ts'
import { findable, isAsking, relationTo } from './people.ts'

/**
 * The only writer of conversations and messages. Every read starts from the reader's own membership, so no role,
 * administrators included, gives access to other people's messages.
 */

/** For .where() beside `conversation_members as member`: what this member did not delete for themselves. */
const kept = (messages = 'messages') => sql<SqlBool>`(${sql.ref(`${messages}.id`)} > coalesce(member.cleared_id, 0)
  and not exists (select from message_deletions gone where gone.message_id = ${sql.ref(`${messages}.id`)} and gone.user_id = member.user_id))`

/** The same place: from somebody else, and not read yet. */
const isNew = (messages = 'messages') => sql<SqlBool>`(${sql.ref(`${messages}.sender_id`)} <> member.user_id and ${sql.ref(`${messages}.id`)} > coalesce(member.last_read_id, 0))`

/** For .where() on 'conversations': that of a group counts only while the reader is in the group and it may talk. */
async function isOpen(ctx: Context): Promise<RawBuilder<SqlBool>> {
  const groups = await rights.talkingGroups(ctx, me(ctx))
  return sql<SqlBool>`(conversations.type <> 'group' or conversations.group_id = ${oneOf(groups)})`
}

/** Everything the reader can open. */
const mine = (ctx: Context, open: RawBuilder<SqlBool>) =>
  ctx.db
    .selectFrom('conversations')
    .innerJoin('conversation_members as member', (join) => join.onRef('member.conversation_id', '=', 'conversations.id').on('member.user_id', '=', me(ctx)))
    .where(open)

/** 404 for a conversation of others, the same as for one that does not exist. */
async function opened(ctx: Context, id: number) {
  const conversation = found(await ctx.db.selectFrom('conversations').select(['id', 'type', 'group_id']).where('id', '=', id).executeTakeFirst())
  allow(await rights.view(ctx, conversation))
  return conversation
}

type PersonRow = { id: number; name: string; avatar_file_id: number | null }

/** The picture shows wherever the profile may be seen. For anybody else the browser would only get a 404. */
export async function personOf(ctx: Context, { id, name, avatar_file_id }: PersonRow) {
  const shown = avatar_file_id !== null && isYes(await userRights.viewProfile(ctx, { id }))
  return { id, name, picture: shown ? files.url({ id: avatar_file_id }) : null }
}

/** What stands above a conversation: the other person, the group, or the reader for their own notes. */
async function withWhom(ctx: Context, type: string, other: PersonRow | null | undefined, group: string | null | undefined): Promise<{ name: string; picture: string | null }> {
  if (type === 'group') return { name: group ?? 'Someone', picture: null }
  const person = type === 'self' ? ctx.user : other
  if (!person) return { name: 'Someone', picture: null }
  const { name, picture } = await personOf(ctx, person)
  return { name: type === 'self' ? `${name} (you)` : name, picture }
}

/* Reading */

/** For the number at the icon: conversations with something new, without the muted ones. */
export async function unreadConversations(ctx: Context): Promise<number> {
  const { number } = await mine(ctx, await isOpen(ctx))
    .where('member.is_muted', '=', false)
    .where((e) => e.exists(e.selectFrom('messages').select('messages.id').whereRef('messages.conversation_id', '=', 'conversations.id').where(kept()).where(isNew())))
    .select(sql<number>`count(*)`.as('number'))
    .executeTakeFirstOrThrow()
  return number
}

/** The newest first. A private conversation shows once it has a message that the reader still has. */
export async function listConversations(ctx: Context) {
  const rows = await mine(ctx, await isOpen(ctx))
    .leftJoin('groups', 'groups.id', 'conversations.group_id')
    .leftJoin('conversation_members as them', (join) =>
      join.onRef('them.conversation_id', '=', 'conversations.id').onRef('them.user_id', '<>', 'member.user_id').on('conversations.type', '=', 'private'),
    )
    .leftJoin('users as other', 'other.id', 'them.user_id')
    .leftJoinLateral(
      (e) =>
        e
          .selectFrom('messages')
          .innerJoin('users as sender', 'sender.id', 'messages.sender_id')
          .select(['messages.id', 'messages.sender_id', 'sender.name as sender', 'messages.created_at', sql<string>`left(messages.body, 80)`.as('text')])
          .whereRef('messages.conversation_id', '=', 'conversations.id')
          .where(kept())
          .orderBy('messages.id', 'desc')
          .limit(1)
          .as('last'),
      (join) => join.onTrue(),
    )
    .leftJoinLateral(
      (e) =>
        e.selectFrom('messages').select(sql<number>`count(*)`.as('unread')).whereRef('messages.conversation_id', '=', 'conversations.id').where(kept()).where(isNew()).as('news'),
      (join) => join.onTrue(),
    )
    .where((e) => e.or([e('conversations.type', '<>', 'private'), e('last.id', 'is not', null)]))
    .select(['conversations.id', 'conversations.type', 'conversations.group_id', 'groups.name as group', 'member.is_starred', 'member.is_muted'])
    .select(['other.id as other_id', 'other.name as other', 'other.avatar_file_id', 'last.sender_id', 'last.sender', 'last.text', 'last.created_at', 'news.unread'])
    .orderBy('conversations.last_message_at', (order) => order.desc().nullsLast())
    .orderBy('conversations.id', 'desc')
    .execute()

  const groups = await rights.talkingGroups(ctx, me(ctx))
  const { requests } = await ctx.db.selectFrom('users').where(isAsking(ctx)).select(sql<number>`count(*)`.as('requests')).executeTakeFirstOrThrow()
  return {
    conversations: await Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        type: row.type,
        ...(await withWhom(ctx, row.type, row.other_id && row.other ? { id: row.other_id, name: row.other, avatar_file_id: row.avatar_file_id } : null, row.group)),
        starred: row.is_starred,
        muted: row.is_muted,
        unread: row.unread ?? 0,
        last: row.text === null ? null : { text: writer(ctx, row) + row.text.toWellFormed(), at: row.created_at },
      })),
    ),
    requests,
    /** The own notes or the conversation of a group are not made yet: see complete(). */
    incomplete: !rows.some((row) => row.type === 'self') || groups.some((id) => !rows.some((row) => row.group_id === id)),
  }
}

function writer(ctx: Context, row: { type: string; sender_id: number | null; sender: string | null }): string {
  if (row.type === 'self') return ''
  if (row.sender_id === me(ctx)) return 'You: '
  return row.type === 'group' ? `${row.sender}: ` : ''
}

/** One conversation with its newest messages, the oldest of them first. */
export async function readConversation(ctx: Context, id: number, count: number) {
  const conversation = await opened(ctx, id)
  const [member, messages, group, other] = await Promise.all([
    ctx.db.selectFrom('conversation_members').selectAll().where('conversation_id', '=', id).where('user_id', '=', me(ctx)).executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom('messages')
      .innerJoin('conversation_members as member', (join) => join.onRef('member.conversation_id', '=', 'messages.conversation_id').on('member.user_id', '=', me(ctx)))
      .innerJoin('users as sender', 'sender.id', 'messages.sender_id')
      .select(['messages.id', 'messages.sender_id', 'messages.body', 'messages.created_at', 'sender.name as sender'])
      .where('messages.conversation_id', '=', id)
      .where(kept())
      .orderBy('messages.id', 'desc')
      .limit(count + 1)
      .execute(),
    conversation.group_id === null
      ? null
      : ctx.db
          .selectFrom('groups')
          .select(['name', sql<number>`(select count(*) from group_members where group_id = groups.id)`.as('people')])
          .where('id', '=', conversation.group_id)
          .executeTakeFirst(),
    conversation.type === 'private' ? otherIn(ctx, id) : null,
  ])
  const newest = messages[0]?.id ?? 0

  return {
    id,
    type: conversation.type,
    ...(await withWhom(ctx, conversation.type, other, group?.name)),
    /** How many are in the group. */
    people: group?.people ?? null,
    person: other ? await withPerson(ctx, other) : null,
    starred: member.is_starred,
    muted: member.is_muted,
    messages: messages
      .slice(0, count)
      .reverse()
      .map(({ sender_id, ...message }) => ({ ...message, mine: sender_id === me(ctx) })),
    hasOlder: messages.length > count,
    /** Up to which message there is something new, or null. The page gives it to markRead() once it is on the screen. */
    unread: newest > (member.last_read_id ?? 0) ? newest : null,
    canSend: isYes(await rights.send(ctx, conversation)),
    enterSends: await preferences.get(ctx, me(ctx), 'message_enter_to_send', true),
  }
}

const otherIn = (ctx: Context, conversationId: number) =>
  ctx.db
    .selectFrom('conversation_members')
    .innerJoin('users', 'users.id', 'conversation_members.user_id')
    .select(['users.id', 'users.name', 'users.avatar_file_id'])
    .where('conversation_id', '=', conversationId)
    .where('user_id', '<>', me(ctx))
    .executeTakeFirst()

/** Where the reader stands with the other one in a private conversation. */
async function withPerson(ctx: Context, { id, name }: PersonRow) {
  const [profile, blocked, relation, needsContact] = await Promise.all([
    userRights.viewProfile(ctx, { id }),
    rights.hasBlocked(ctx, me(ctx), id),
    relationTo(ctx, id),
    rights.needsContact(ctx, id),
  ])
  return { id, name, profile: isYes(profile), blocked, relation, needsContact }
}

/** People by name, and messages in the reader's own conversations, the newest first. */
export async function search(ctx: Context, text: string) {
  const [people, messages] = await Promise.all([
    ctx.db
      .selectFrom('users')
      .select(['id', 'name', 'avatar_file_id'])
      .where(await findable(ctx))
      .where(contains('users.name', text))
      .orderBy('name')
      .orderBy('id')
      .limit(20)
      .execute(),
    mine(ctx, await isOpen(ctx))
      .innerJoin('messages', 'messages.conversation_id', 'conversations.id')
      .innerJoin('users as sender', 'sender.id', 'messages.sender_id')
      .select(['messages.id', 'messages.conversation_id', 'messages.body', 'sender.name as sender'])
      .where(kept())
      .where(contains('messages.body', text))
      .orderBy('messages.id', 'desc')
      .limit(20)
      .execute(),
  ])
  return {
    people: await Promise.all(people.map((person) => personOf(ctx, person))),
    messages: messages.map(({ id, conversation_id, sender, body }) => ({ id, conversationId: conversation_id, sender, text: around(body, text) })),
  }
}

/** The part of a message with the words that were looked for. */
function around(body: string, text: string): string {
  const at = Math.max(0, body.toLowerCase().indexOf(text.toLowerCase()))
  const from = Math.max(0, at - 40)
  const to = at + text.length + 40
  return `${from > 0 ? '...' : ''}${body.slice(from, to).toWellFormed()}${to < body.length ? '...' : ''}`
}

/* Making */

/** The private conversation with each of these people, or the reader's own notes. Made on first use. */
export const conversationsWith = (ctx: Context, userIds: number[]): Promise<number[]> =>
  inTransaction(ctx, async (ctx) => {
    const own = me(ctx)
    const pairs = new Map(userIds.map((id) => [id === own ? `self:${own}` : `${Math.min(own, id)}:${Math.max(own, id)}`, id]))
    await ctx.db
      .insertInto('conversations')
      .values([...pairs].map(([pair_key, id]) => ({ type: id === own ? 'self' : 'private', pair_key })))
      .onConflict((conflict) => conflict.column('pair_key').doNothing())
      .execute()
    const conversations = await ctx.db
      .selectFrom('conversations')
      .select(['id', 'pair_key'])
      .where('pair_key', '=', sql<string>`any(${[...pairs.keys()]}::text[])`)
      .execute()
    const members = conversations.flatMap(({ id, pair_key }) => {
      const other = pairs.get(pair_key ?? '') ?? own
      return [...new Set([own, other])].map((user_id) => ({ conversation_id: id, user_id, is_starred: other === own }))
    })
    await ctx.db
      .insertInto('conversation_members')
      .values(members)
      .onConflict((conflict) => conflict.columns(['conversation_id', 'user_id']).doNothing())
      .execute()
    return conversations.map((conversation) => conversation.id)
  })

/** Makes the reader's own notes and joins them to their groups that talk, as far as the list lacks them. */
export const complete = (ctx: Context): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    await conversationsWith(ctx, [me(ctx)])
    const groups = await rights.talkingGroups(ctx, me(ctx))
    if (!groups.length) return
    await ctx.db
      .insertInto('conversations')
      .values(groups.map((group_id) => ({ type: 'group', group_id })))
      .onConflict((conflict) => conflict.column('group_id').doNothing())
      .execute()
    await join(ctx, sql`conversations.group_id = ${oneOf(groups)} and group_members.user_id = ${me(ctx)}`)
  })

/** People into the conversation of their group. What was said before somebody joined is not new to them. */
const join = (ctx: Context, who: RawBuilder<unknown>) =>
  sql`insert into conversation_members (conversation_id, user_id, last_read_id, created_at, updated_at)
    select conversations.id, group_members.user_id, (select max(id) from messages where conversation_id = conversations.id), ${new Date()}, ${new Date()}
    from conversations join group_members on group_members.group_id = conversations.group_id
    where ${who} on conflict do nothing`.execute(ctx.db)

/* Sending */

/** What stands in the way is said at the field, because the other person may have changed their mind while the page was open. */
export async function send(ctx: Context, id: number, body: string): Promise<void> {
  const conversation = await opened(ctx, id)
  const answer = await rights.send(ctx, conversation)
  if (typeof answer === 'object') fieldErrors({ body: answer.no })
  allow(answer)
  const key = `message|${me(ctx)}`
  if (waitFor(key, 30)) fieldErrors({ body: 'You are sending messages very quickly. Wait a minute and try again.' })
  hit(key, 60)

  await inTransaction(ctx, async (ctx) => {
    // Members who have not opened the list yet still get the message and its number at the icon.
    if (conversation.type === 'group') await join(ctx, sql`conversations.id = ${id}`)
    const messageIds = await write(ctx, [id], body)
    const other = conversation.type === 'private' ? await otherIn(ctx, id) : undefined
    if (other) await announce(ctx, [other.id], messageIds, `/messages/${id}`)
  })
}

/**
 * The same text to each of these people, in their own conversation with the sender. For "Send a message" in the lists of
 * staff, who can always reach the people they teach: it does not ask who may write to whom.
 */
export async function sendToEach(ctx: Context, userIds: number[], body: string): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    // One statement of PostgreSQL takes 65 535 values.
    for (let from = 0; from < userIds.length; from += 1000) {
      const some = userIds.slice(from, from + 1000)
      const messageIds = await write(ctx, await conversationsWith(ctx, some), body)
      await announce(ctx, some, messageIds, `/messages?user=${me(ctx)}`)
    }
  })
}

async function write(ctx: Context, conversationIds: number[], body: string): Promise<number[]> {
  // One at a time, so messages appear in the order of their ids and "read up to here" never skips one.
  await ctx.db.selectFrom('conversations').select('id').where('id', '=', oneOf(conversationIds)).orderBy('id').forUpdate().execute()
  const now = new Date()
  const messages = await ctx.db
    .insertInto('messages')
    .values(conversationIds.map((conversation_id) => ({ conversation_id, sender_id: me(ctx), body, created_at: now, updated_at: now })))
    .returning('id')
    .execute()
  const ids = messages.map((message) => message.id)
  await ctx.db.updateTable('conversations').set({ last_message_at: now, updated_at: now }).where('id', '=', oneOf(conversationIds)).execute()
  await ctx.db
    .updateTable('conversation_members')
    .from('messages')
    .set((e) => ({ last_read_id: e.ref('messages.id'), updated_at: now }))
    .where('messages.id', '=', oneOf(ids))
    .whereRef('conversation_members.conversation_id', '=', 'messages.conversation_id')
    .where('conversation_members.user_id', '=', me(ctx))
    .execute()
  return ids
}

/** An email, but only when the message is still unread after ten minutes. It never holds the text. */
const announce = (ctx: Context, userIds: number[], messageIds: number[], url: string): Promise<void> =>
  notify(ctx, userIds, {
    type: 'message.received',
    title: `${ctx.user?.name} sent you a message`,
    url,
    senderId: me(ctx),
    mail: { button: 'Read the message' },
    data: { messageIds },
    only: 'mail',
    mailAt: new Date(Date.now() + 600_000),
  })

/** Whose oldest unread message this is, so that several in a row give one email. */
export async function stillUnread(ctx: Context, userIds: number[], { messageIds }: Record<string, unknown>): Promise<number[]> {
  if (!(await settings.get(ctx, 'messaging_enabled'))) return []
  const rows = await ctx.db
    .selectFrom('messages')
    .innerJoin('conversation_members as member', 'member.conversation_id', 'messages.conversation_id')
    .select('member.user_id')
    .where('messages.id', '=', oneOf(messageIds as number[]))
    .where('member.user_id', '=', oneOf(userIds))
    .where('member.is_muted', '=', false)
    .where(kept())
    .where(isNew())
    .where(
      sql<SqlBool>`not exists (select from messages earlier
        where earlier.conversation_id = messages.conversation_id and earlier.id < messages.id and ${kept('earlier')} and ${isNew('earlier')})`,
    )
    .execute()
  return rows.map((row) => row.user_id)
}

/* What somebody does with a conversation, for themselves only */

const change = (ctx: Context, conversationId: number) =>
  ctx.db.updateTable('conversation_members').set({ updated_at: new Date() }).where('conversation_id', '=', conversationId).where('user_id', '=', me(ctx))

/** Up to the last message that was on the screen. It never goes back. */
export async function markRead(ctx: Context, id: number, messageId: number): Promise<void> {
  await opened(ctx, id)
  found(await ctx.db.selectFrom('messages').select('id').where('id', '=', messageId).where('conversation_id', '=', id).executeTakeFirst())
  await change(ctx, id)
    .set({ last_read_id: messageId })
    .where((e) => e.or([e('last_read_id', 'is', null), e('last_read_id', '<', messageId)]))
    .execute()
}

export async function star(ctx: Context, id: number, on: boolean): Promise<void> {
  await opened(ctx, id)
  await change(ctx, id).set({ is_starred: on }).execute()
}

export async function mute(ctx: Context, id: number, on: boolean): Promise<void> {
  await opened(ctx, id)
  await change(ctx, id).set({ is_muted: on }).execute()
}

export async function deleteMessages(ctx: Context, id: number, messageIds: number[]): Promise<void> {
  await opened(ctx, id)
  await sql`insert into message_deletions (message_id, user_id, created_at, updated_at)
    select id, ${me(ctx)}, ${new Date()}, ${new Date()} from messages where conversation_id = ${id} and id = ${oneOf(messageIds)}
    on conflict do nothing`.execute(ctx.db)
}

/** Empties the conversation. A new message brings it back without the old ones. */
export async function clear(ctx: Context, id: number): Promise<void> {
  const { type } = await opened(ctx, id)
  await change(ctx, id)
    .set({ cleared_id: sql<number | null>`(select max(id) from messages where conversation_id = ${id})`, is_starred: type === 'self' })
    .execute()
}
