import { z } from 'zod'
import { messageForm, messagePreferences } from '../../../shared/messages.ts'
import type { Context } from '../../core/context.ts'
import { missing } from '../../core/errors.ts'
import { limit } from '../../core/limits.ts'
import {
  chooseEmail,
  chooseNotice,
  disableNotices,
  latestNotices,
  listNotices,
  markAllRead,
  markRead as markNoticeRead,
  noticeChoices,
  openNotice,
  removeNotice,
  unreadNotices,
} from '../../core/notify.ts'
import { preferences } from '../../core/preferences.ts'
import { settings } from '../../core/settings.ts'
import { person, router } from '../../core/trpc.ts'
import {
  clear,
  complete,
  conversationsWith,
  deleteMessages,
  listConversations,
  markRead,
  mute,
  personOf,
  readConversation,
  search,
  send,
  star,
  unreadConversations,
} from './conversations.ts'
import { acceptContact, addContact, block, blockedBy, contactsOf, meet, removeContact, requestsTo, unblock } from './people.ts'

const isOn = (ctx: Context) => settings.get(ctx, 'messaging_enabled')

/** As if there were no messages at all while they are turned off. */
const talker = person.use(async ({ ctx, next }) => {
  if (!(await isOn(ctx))) missing()
  return next()
})

const id = z.number().int().min(1)
const conversation = z.object({ conversationId: id })
const somebody = z.object({ userId: id })
const change = conversation.extend({ on: z.boolean() })
const notice = z.object({ id: z.string().max(100) })
const on = z.object({ on: z.boolean() })

const asPeople = (ctx: Context, rows: Awaited<ReturnType<typeof contactsOf>>) => Promise.all(rows.map((row) => personOf(ctx, row)))

export const messagesRouter = router({
  /** For the number at the icon. Null: messages are turned off. */
  unread: person.query(async ({ ctx }) => ((await isOn(ctx)) ? unreadConversations(ctx) : null)),

  // ---- Conversations

  list: talker.query(({ ctx }) => listConversations(ctx)),
  complete: talker.mutation(({ ctx }) => complete(ctx)),
  search: talker.input(z.object({ text: z.string().trim().min(1).max(100) })).query(({ ctx, input }) => {
    limit(`search messages|${ctx.user.id}`, 60, 60)
    return search(ctx, input.text)
  }),
  // shortcut: nobody reads back further than 5000 messages. Ask for the ones before a message when somebody does.
  conversation: talker.input(conversation.extend({ count: z.number().int().min(1).max(5000) })).query(({ ctx, input }) => readConversation(ctx, input.conversationId, input.count)),
  /** The conversation with this person. Made on first use, and the other one sees nothing of it before there is a message. */
  write: talker.input(somebody).mutation(async ({ ctx, input }) => {
    await meet(ctx, input.userId)
    const [conversationId] = await conversationsWith(ctx, [input.userId])
    return { id: conversationId ?? missing() }
  }),
  send: talker.input(conversation.extend(messageForm.shape)).mutation(({ ctx, input }) => send(ctx, input.conversationId, input.body)),
  read: talker.input(conversation.extend({ messageId: id })).mutation(({ ctx, input }) => markRead(ctx, input.conversationId, input.messageId)),
  star: talker.input(change).mutation(({ ctx, input }) => star(ctx, input.conversationId, input.on)),
  mute: talker.input(change).mutation(({ ctx, input }) => mute(ctx, input.conversationId, input.on)),
  deleteMessages: talker
    .input(conversation.extend({ messageIds: z.array(id).max(1000, 'Choose at most 1000 messages at a time.') }))
    .mutation(({ ctx, input }) => deleteMessages(ctx, input.conversationId, input.messageIds)),
  clear: talker.input(conversation).mutation(({ ctx, input }) => clear(ctx, input.conversationId)),

  // ---- People

  contacts: talker.query(async ({ ctx }) => asPeople(ctx, await contactsOf(ctx))),
  requests: talker.query(async ({ ctx }) => asPeople(ctx, await requestsTo(ctx))),
  addContact: talker.input(somebody).mutation(({ ctx, input }) => addContact(ctx, input.userId)),
  acceptContact: talker.input(somebody).mutation(({ ctx, input }) => acceptContact(ctx, input.userId)),
  removeContact: talker.input(somebody).mutation(({ ctx, input }) => removeContact(ctx, input.userId)),
  block: talker.input(somebody).mutation(({ ctx, input }) => block(ctx, input.userId)),
  unblock: talker.input(somebody).mutation(({ ctx, input }) => unblock(ctx, input.userId)),

  preferences: talker.query(async ({ ctx }) => ({
    values: {
      privacy: await preferences.get<z.infer<typeof messagePreferences>['privacy']>(ctx, ctx.user.id, 'message_privacy', 'courses'),
      enter: await preferences.get(ctx, ctx.user.id, 'message_enter_to_send', true),
    },
    blocked: await asPeople(ctx, await blockedBy(ctx)),
  })),
  savePreferences: talker.input(messagePreferences).mutation(async ({ ctx, input }) => {
    await preferences.set(ctx, ctx.user.id, 'message_privacy', input.privacy)
    await preferences.set(ctx, ctx.user.id, 'message_enter_to_send', input.enter)
  }),

  // ---- The bell and its page. core/notify.ts only knows those of the reader.

  notices: router({
    unread: person.query(({ ctx }) => unreadNotices(ctx)),
    latest: person.query(({ ctx }) => latestNotices(ctx)),
    list: person.input(z.object({ unreadOnly: z.boolean(), page: z.number().int().min(1).max(1_000_000) })).query(({ ctx, input }) => listNotices(ctx, input)),
    /** Marks it as read and gives the page it is about, or null. */
    open: person.input(notice).mutation(({ ctx, input }) => openNotice(ctx, input.id)),
    read: person.input(notice).mutation(({ ctx, input }) => markNoticeRead(ctx, input.id)),
    readAll: person.mutation(({ ctx }) => markAllRead(ctx)),
    remove: person.input(notice).mutation(({ ctx, input }) => removeNotice(ctx, input.id)),

    choices: person.query(({ ctx }) => noticeChoices(ctx)),
    choose: person.input(on.extend({ key: z.string().max(100), channel: z.enum(['web', 'mail']) })).mutation(async ({ ctx, input }) => {
      // Kinds for staff are not on the page of a student, so they cannot be chosen either.
      const { groups } = await noticeChoices(ctx)
      if (!groups.some((group) => group.types.some((type) => type.key === input.key))) missing()
      await chooseNotice(ctx, input.key, input.channel, input.on)
    }),
    disable: person.input(on).mutation(({ ctx, input }) => disableNotices(ctx, input.on)),
    allowEmail: person.input(on).mutation(({ ctx, input }) => chooseEmail(ctx, input.on)),
  }),
})
