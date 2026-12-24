import type { Context } from '../core/context.ts'
import { settings } from '../core/settings.ts'
import { type Answer, knownIf } from './answer.ts'
import { enrolmentsOf, findCourse, groupsOf, me, type Row } from './facts.ts'
import { managesSite } from './roles.ts'

type ConversationRow = Row<'conversations', 'id' | 'type' | 'group_id'>

/** The groups whose conversation this person can open. */
export async function talkingGroups(ctx: Context, userId: number): Promise<number[]> {
  const [groups, enrolments] = await Promise.all([groupsOf(ctx, userId), enrolmentsOf(ctx, userId)])
  return groups.filter((group) => group.messaging && enrolments.some((enrolment) => enrolment.course_id === group.course_id)).map((group) => group.id)
}

export async function view(ctx: Context, conversation: ConversationRow): Promise<Answer> {
  if (!(await settings.get(ctx, 'messaging_enabled'))) return 'missing'
  if (!(await memberIds(ctx, conversation.id)).includes(me(ctx))) return 'missing'
  return knownIf(conversation.type !== 'group' || (await talkingGroups(ctx, me(ctx))).includes(conversation.group_id ?? 0))
}

const memberIds = async (ctx: Context, conversationId: number): Promise<number[]> =>
  (await ctx.db.selectFrom('conversation_members').select('user_id').where('conversation_id', '=', conversationId).execute()).map((row) => row.user_id)

/** The answer never says that the other person blocked them. */
export async function send(ctx: Context, conversation: ConversationRow): Promise<Answer> {
  const seen = await view(ctx, conversation)
  if (seen !== 'yes' || conversation.type !== 'private') return seen
  const other = (await memberIds(ctx, conversation.id)).find((id) => id !== me(ctx))
  return other !== undefined && !(await hasBlocked(ctx, me(ctx), other)) && (await mayWrite(ctx, other)) ? 'yes' : { no: 'You cannot send messages to this person.' }
}

export const hasBlocked = async (ctx: Context, userId: number, otherId: number): Promise<boolean> =>
  (await ctx.db.selectFrom('blocked_users').select('id').where('user_id', '=', userId).where('blocked_id', '=', otherId).executeTakeFirst()) !== undefined

/**
 * Staff can always reach the people they teach, and site staff everyone, so a block or a privacy choice never cuts a
 * student off from their teacher. Everyone else needs no block and either a contact or a shared course.
 */
export async function mayWrite(ctx: Context, otherId: number): Promise<boolean> {
  const other = await ctx.db.selectFrom('users').select(['suspended_at', 'erased_at']).where('id', '=', otherId).executeTakeFirst()
  if (!other || other.suspended_at !== null || other.erased_at !== null) return false
  if (otherId === me(ctx) || managesSite(ctx.user) || (await teaches(ctx, otherId))) return true
  return !(await hasBlocked(ctx, otherId, me(ctx))) && !(await needsContact(ctx, otherId))
}

/** Whether only a contact may write. A block does not count, so asking tells nobody that they are blocked. */
export async function needsContact(ctx: Context, otherId: number): Promise<boolean> {
  if (await areContacts(ctx, otherId)) return false
  const choice = await ctx.db.selectFrom('user_preferences').select('value').where('user_id', '=', otherId).where('name', '=', 'message_privacy').executeTakeFirst()
  return JSON.parse(choice?.value ?? '"courses"') !== 'courses' || !(await shareCourse(ctx, otherId))
}

const areContacts = async (ctx: Context, otherId: number): Promise<boolean> =>
  (await ctx.db
    .selectFrom('contacts')
    .select('id')
    .where('accepted_at', 'is not', null)
    .where((e) => e.or([e.and({ user_id: me(ctx), contact_id: otherId }), e.and({ user_id: otherId, contact_id: me(ctx) })]))
    .executeTakeFirst()) !== undefined

async function teaches(ctx: Context, otherId: number): Promise<boolean> {
  const [mine, theirs] = await Promise.all([enrolmentsOf(ctx, me(ctx)), enrolmentsOf(ctx, otherId)])
  return mine.some((enrolment) => enrolment.role !== 'student' && theirs.some((other) => other.course_id === enrolment.course_id))
}

async function shareCourse(ctx: Context, otherId: number): Promise<boolean> {
  const [mine, theirs] = await Promise.all([enrolmentsOf(ctx, me(ctx)), enrolmentsOf(ctx, otherId)])
  const shared = theirs.filter((other) => mine.some((enrolment) => enrolment.course_id === other.course_id))
  return (await Promise.all(shared.map((enrolment) => findCourse(ctx, enrolment.course_id)))).some((course) => course?.is_published)
}
