import { type KyselyPlugin, sql } from 'kysely'
import { expect, vi } from 'vitest'
import { type Activity, activityForm, changeActivity, createActivity } from '../../server/core/activities.ts'
import { type PersonContext, systemContext } from '../../server/core/context.ts'
import { itemFor } from '../../server/core/gradebook.ts'
import { openForum } from '../../server/modules/forums/forum.ts'
import { activityInput } from '../../shared/course.ts'
import type { ForumSettings } from '../../shared/forums.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

/** A course with a teacher and two students, and short ways to make a forum and to talk in it. */
export async function makeScene(values: Given<'courses'> = {}) {
  const t = await makeKit()
  // The queue has a clock of its own, which has to follow at() too.
  await sql`create or replace function pgboss.job_now() returns timestamptz language sql stable as 'select public.now()'`.execute(t.db)
  const course = await t.make.course({ completion_enabled: true, starts_at: null, ends_at: null, ...values })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course, { name: 'Tomas Reyes' })
  const student = await t.make.student(course, { name: 'Priya Shah' })
  const other = await t.make.student(course, { name: 'Omar Haddad' })

  /** A new request of this person: nothing is remembered of the last one. */
  const as = (user: Row<'users'>): PersonContext => ({ ...systemContext(t.db), user, session: { id: '', user_id: user.id, data: {} } })
  const fresh = (activity: Pick<Activity, 'id'>) => t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()

  /** Made with the form of the teacher, as the page does it. */
  const forum = (settings: Partial<ForumSettings> = {}, values: object = {}): Promise<Activity> =>
    createActivity(as(teacher), course.id, 'forum', activityInput.parse({ title: 'Questions', section_id: section.id, ...values, settings }))

  async function change(activity: Activity, settings: Partial<ForumSettings>, values: object = {}): Promise<Activity> {
    const now = await fresh(activity)
    const old = await activityForm(as(teacher), now)
    return changeActivity(as(teacher), now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
  }

  /** Starts a discussion and gives its id. */
  const start = async (user: Row<'users'>, activity: { id: number }, values: Partial<Parameters<ReturnType<typeof t.as>['forums']['start']>[0]> = {}): Promise<number> =>
    (await t.as(user).forums.start({ activityId: activity.id, title: 'A question', body: 'Who can help?', ...values })).id
  /** Answers and gives the id of the post. */
  const reply = async (user: Row<'users'>, discussionId: number, values: Partial<Parameters<ReturnType<typeof t.as>['forums']['reply']>[0]> = {}): Promise<number> =>
    (await t.as(user).forums.reply({ discussionId, body: 'I can.', ...values })).id

  /** Sets the clock. Who is logged in stays so, also over days. */
  async function at(moment: string | Date) {
    await t.at(moment)
    await t.db
      .updateTable('sessions')
      .set({ last_activity: Math.floor(Date.now() / 1000) })
      .execute()
  }
  /** Does what waits. The queue wants a job to be older than now, so a clock that stands still moves on a little. */
  async function work() {
    const frozen = vi.isFakeTimers()
    do if (frozen) await t.at(new Date(Date.now() + 1000))
    while ((await t.jobs.all()).length > 0)
  }

  return {
    ...{ at, work },
    ...{ t, db: t.db, make: t.make, course, section, teacher, student, other, as, forum, change, start, reply },
    set: (activity: { id: number }, values: Given<'forums'>) => t.db.updateTable('forums').set(values).where('activity_id', '=', activity.id).execute(),
    board: (user: Row<'users'>, activity: { id: number }, list: object = {}) => t.as(user).forums.board({ activityId: activity.id, ...list }),
    thread: (user: Row<'users'>, discussionId: number, at: object = {}) => t.as(user).forums.thread({ discussionId, ...at }),
    place: (user: Row<'users'>, activity: { id: number }) => openForum(as(user), activity.id),
    opening: async (discussionId: number) =>
      t.db.selectFrom('posts').selectAll().where('discussion_id', '=', discussionId).where('parent_id', 'is', null).executeTakeFirstOrThrow(),
    item: async (activity: Activity) => itemFor(t.ctx, activity),
    async mark(activity: Activity, user: Row<'users'>) {
      const row = await t.db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .select('points')
        .where('activity_id', '=', activity.id)
        .where('grades.user_id', '=', user.id)
        .executeTakeFirst()
      return row?.points ?? null
    },
    done: async (activity: { id: number }, user: Row<'users'>) =>
      (await t.db.selectFrom('activity_completions').select('id').where('activity_id', '=', activity.id).where('user_id', '=', user.id).executeTakeFirst()) !== undefined,
  }
}

/** Counts the queries of what is done with this context. */
export async function queriesOf(ctx: PersonContext, work: (ctx: PersonContext) => Promise<unknown>): Promise<number> {
  let count = 0
  const counter: KyselyPlugin = {
    transformQuery: ({ node }) => {
      count++
      return node
    },
    transformResult: async ({ result }) => result,
  }
  await work({ ...ctx, memo: new Map(), db: ctx.db.withPlugin(counter) })
  return count
}

/** For toMatchObject on a failed call: the message at each field. */
export const wrong = (fields: Record<string, string>) => ({ cause: { fields } })
/** Any text with this in it. */
export const containing = (text: string) => expect.stringContaining(text) as unknown as string
export const refused = { code: 'FORBIDDEN' }
export const gone = { code: 'NOT_FOUND' }
