import type { Context } from '../../core/context.ts'
import { latestNotices } from '../../core/notify.ts'
import { blockedBy, contactsOf } from './people.ts'

const nameOnly = ({ name }: { name: string }) => name

/** For "Your data", which asks as that person. What others wrote to them is theirs. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const [sent, contacts, blocked, notices] = await Promise.all([
    ctx.db.selectFrom('messages').select(['created_at', 'body']).where('sender_id', '=', userId).orderBy('id').execute(),
    contactsOf(ctx),
    blockedBy(ctx),
    latestNotices(ctx, 100_000),
  ])
  return {
    messages_sent: sent,
    contacts: contacts.map(nameOnly),
    blocked_users: blocked.map(nameOnly),
    notifications: notices.map(({ title, body, created_at }) => ({ title, body, created_at })),
  }
}

/** Their notes to themselves, contacts and blocks go. What they wrote to others stays with those, under "Former user". */
export async function erase({ db }: Context, userId: number): Promise<void> {
  await db
    .deleteFrom('contacts')
    .where((e) => e.or({ user_id: userId, contact_id: userId }))
    .execute()
  await db
    .deleteFrom('blocked_users')
    .where((e) => e.or({ user_id: userId, blocked_id: userId }))
    .execute()

  const notes = await db.selectFrom('conversations').select('id').where('pair_key', '=', `self:${userId}`).executeTakeFirst()
  if (!notes) return
  await db
    .deleteFrom('message_deletions')
    .where('message_id', 'in', (e) => e.selectFrom('messages').select('id').where('conversation_id', '=', notes.id))
    .execute()
  await db.deleteFrom('conversation_members').where('conversation_id', '=', notes.id).execute()
  await db.deleteFrom('messages').where('conversation_id', '=', notes.id).execute()
  await db.deleteFrom('conversations').where('id', '=', notes.id).execute()
}
