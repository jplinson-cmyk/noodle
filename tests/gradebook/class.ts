import type { inferRouterInputs } from '@trpc/server'
import { sql } from 'kysely'
import { expect, vi } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import type { gradebookRouter } from '../../server/modules/gradebook/router.ts'
import { newCategory, newItem } from '../../shared/gradebook.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

export { queries, refused, wrong } from '../assignments/class.ts'

type Input = inferRouterInputs<typeof gradebookRouter>
export type User = Row<'users'>

export const table = { group: null, search: '', first: '', last: '', sort: 'name', dir: 'asc', page: 1, perPage: 25 } as const
export const events = { group: null, student: null, item: null, grader: null, from: null, to: null, revised: false, page: 1 } as const
export const item = newItem
export const category = newCategory
/** A line of "Single view" where nobody did anything. */
export const empty = { points: '', feedback: '', excluded: false, hidden: false, locked: false }

/** A course with a teacher and two students, and the calls that most tests make. */
export async function makeClass() {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Introduction to Astronomy', code: 'AST 101' })
  const courseId = course.id
  const teacher = await t.make.teacher(course, { name: 'Theo Teacher' })
  const amina = await t.make.student(course, { name: 'Amina Zeller', email: 'amina@example.test' })
  const ben = await t.make.student(course, { name: 'Ben Adams', email: 'ben@example.test' })
  const find = async (id: number) => gradebook.findItem(await t.ctxOf(teacher), id, courseId)

  return {
    t,
    course,
    courseId,
    teacher,
    amina,
    ben,
    find,
    /** An item without an activity. */
    item: (given: Given<'grade_items'> = {}) => t.make.gradeItem({ course_id: courseId, ...given }),
    /** A category in the course, or in another one. */
    part: async (name: string, given: gradebook.CategoryData = {}) => gradebook.saveCategory(await t.ctxOf(teacher), courseId, { ...given, name }),
    /** An activity with its item. */
    async graded(type: 'assignment' | 'quiz', given: Given<'activities'> = {}) {
      const activity = (await t.make[type]({ course_id: courseId, ...given })) as Activity
      return { activity, item: await gradebook.itemFor(await t.ctxOf(teacher), activity) }
    },
    /** Marked in the gradebook. */
    mark: async (of: { id: number }, points: number | null, who: User = amina, more: gradebook.Marking = {}) =>
      gradebook.record(await t.ctxOf(teacher), await find(of.id), who.id, points, { markerId: teacher.id, source: 'gradebook', ...more }),
    /** Marked by the activity itself. */
    automatic: async (of: { id: number }, points: number, who: User = amina) => gradebook.record(t.ctx, await find(of.id), who.id, points),
    grade: (of: { id: number }, who: User = amina) => t.db.selectFrom('grades').selectAll().where('grade_item_id', '=', of.id).where('user_id', '=', who.id).executeTakeFirst(),

    /** Does something after a call has read the grades of this item, and before it writes them. */
    async meanwhile<Answer>(of: { id: number }, call: () => Promise<Answer>, change: () => Promise<unknown>): Promise<Answer> {
      let answer!: Promise<Answer>
      await t.db.transaction().execute(async (db) => {
        // hold() waits for this.
        await db.selectFrom('grade_items').select('id').where('id', '=', of.id).forShare().execute()
        answer = call()
        answer.catch(() => {})
        const waiting = sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
        await vi.waitFor(async () => expect((await waiting.execute(t.db)).rows).toHaveLength(1), 10_000)
        await change()
      })
      return answer
    },

    /* The API */
    as: (user: User) => t.as(user).gradebook,
    table: (given: Partial<Input['table']> = {}, user: User = teacher) => t.as(user).gradebook.table({ courseId, ...table, ...given }),
    type: (of: { id: number }, value: string, who: User = amina, by: User = teacher) => t.as(by).gradebook.mark({ courseId, itemId: of.id, studentId: who.id, value }),
    history: (given: Partial<Input['history']> = {}, user: User = teacher) => t.as(user).gradebook.history({ courseId, ...events, ...given }),
  }
}
export type Class = Awaited<ReturnType<typeof makeClass>>
