import type { inferRouterInputs } from '@trpc/server'
import { settings } from '../../server/core/settings.ts'
import type { messagesRouter } from '../../server/modules/messages/router.ts'
import { makeKit, type Row } from '../kit/index.ts'

export { queries, refused, wrong } from '../assignments/class.ts'

export type User = Row<'users'>
export type Scene = Awaited<ReturnType<typeof makeScene>>
type Preferences = inferRouterInputs<typeof messagesRouter>['savePreferences']

/** Two classmates and their teacher, and short ways to talk. */
export async function makeScene() {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Astronomy', starts_at: null, ends_at: null })
  const ann = await t.make.student(course, { name: 'Ann Archer' })
  const ben = await t.make.student(course, { name: 'Ben Baker' })
  const teacher = await t.make.teacher(course, { name: 'Tess Teacher' })

  const as = (user: User) => t.as(user).messages
  const chat = async (from: User, to: User) => (await as(from).write({ userId: to.id })).id
  /** Writes to somebody in their private conversation, and gives its number. */
  async function say(from: User, to: User, body = 'Hello') {
    const conversationId = await chat(from, to)
    await as(from).send({ conversationId, body })
    return conversationId
  }
  const read = (user: User, conversationId: number, count = 50) => as(user).conversation({ conversationId, count })

  return {
    ...{ t, course, ann, ben, teacher, as, chat, say, read },
    texts: async (user: User, conversationId: number, count?: number) => (await read(user, conversationId, count)).messages.map((message) => message.body),
    list: async (user: User) => (await as(user).list()).conversations,
    /** As the page does it: the list, what it lacks, and the list again. */
    async open(user: User) {
      const first = await as(user).list()
      if (first.incomplete) await as(user).complete()
      return (await as(user).list()).conversations
    },
    /** Reads up to the end, as whoever has it on the screen. */
    async see(user: User, conversationId: number) {
      const { unread } = await read(user, conversationId)
      if (unread) await as(user).read({ conversationId, messageId: unread })
    },
    team: (people: User[], name = 'Red team') => t.make.groupOf(course, people, { name, messaging: true }),
    names: async (list: Promise<{ name: string }[]>) => (await list).map((one) => one.name),
    prefer: (user: User, values: Partial<Preferences>) => as(user).savePreferences({ privacy: 'courses', enter: true, ...values }),
    setting: async (name: 'messaging_enabled' | 'students_see_participants', value: boolean) =>
      settings.change(await t.ctxOf(await t.make.administrator()), { [name]: value }),
    count: async (table: 'messages' | 'message_deletions' | 'conversations' | 'contacts') => (await t.db.selectFrom(table).select('id').execute()).length,
  }
}
