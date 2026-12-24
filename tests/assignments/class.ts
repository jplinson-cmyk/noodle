import { TRPCError } from '@trpc/server'
import { getHTTPStatusCodeFromError } from '@trpc/server/http'
import pg from 'pg'
import { expect, vi } from 'vitest'
import { findActivity } from '../../server/core/activities.ts'
import { FieldErrors } from '../../server/core/errors.ts'
import { type Item, itemFor } from '../../server/core/gradebook.ts'
import * as submissions from '../../server/modules/assignments/submissions.ts'
import { findStaffTask } from '../../server/modules/assignments/task.ts'
import { type Api, type Given, makeKit, type Row } from '../kit/index.ts'

export type User = Row<'users'>
type Input<Name extends keyof Api['assignments']> = Parameters<Api['assignments'][Name]>[0]

export const hour = 3_600_000
export const day = 24 * hour
/** Whole minutes, because that is what a date field knows. */
export const from = (ms: number) => new Date(Math.floor((Date.now() + ms) / 60_000) * 60_000)
/** As a date field sends it. The site of the tests is in UTC. */
export const typed = (moment: Date) => moment.toISOString().slice(0, 16)

/** A course with a teacher, an assistant, two students and one assignment that is due in a week. Marks start hidden. */
export async function makeClass(settings: Given<'assignments'> = {}, more: Given<'activities'> = {}) {
  const t = await makeKit()
  const { make, db } = t
  const course = await make.course()
  const teacher = await make.teacher(course, { name: 'Theo Teacher' })
  const assistant = await make.assistant(course, { name: 'Asta Assistant' })
  const ada = await make.student(course, { name: 'Ada First' })
  const ben = await make.student(course, { name: 'Ben Second' })
  const activity = await make.assignment({ course_id: course.id, due_at: from(7 * day), ...more }, { accepts_text: true, ...settings })
  const activityId = activity.id
  await db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', activityId).execute()

  const taskFor = async (user: User) => {
    const ctx = await t.ctxOf(user)
    return { ctx, task: await findStaffTask(ctx, activityId) }
  }
  const scope = { activityId, group: null, left: false }

  return {
    t,
    make,
    db,
    course,
    teacher,
    assistant,
    ada,
    ben,
    activity,
    activityId,
    scope,

    set: (values: Given<'activities'>) =>
      db
        .updateTable('activities')
        .set(values as object)
        .where('id', '=', activityId)
        .execute(),
    setAssignment: (values: Given<'assignments'>) => db.updateTable('assignments').set(values).where('activity_id', '=', activityId).execute(),
    setItem: (values: Given<'grade_items'>) => db.updateTable('grade_items').set(values).where('activity_id', '=', activityId).execute(),
    setCourse: (values: Given<'courses'>) =>
      db
        .updateTable('courses')
        .set(values as object)
        .where('id', '=', course.id)
        .execute(),
    item: async (): Promise<Item> => itemFor(t.ctx, await findActivity(t.ctx, activityId)),

    /** Handed in without going through the page. */
    sent: (by: User, given: Given<'submissions'> = {}) => make.submission({ activity_id: activityId, user_id: by.id, status: 'submitted', ...given }),
    /** Their newest version. */
    work: async (of: User) => {
      const work = await db
        .selectFrom('submissions')
        .selectAll()
        .where('user_id', '=', of.id)
        .where('activity_id', '=', activityId)
        .orderBy('number', 'desc')
        .limit(1)
        .executeTakeFirst()
      if (!work) throw new Error(`${of.name} has no work.`)
      return work
    },
    works: () => db.selectFrom('submissions').selectAll().where('activity_id', '=', activityId).orderBy('id').execute(),
    grade: async (of: User) =>
      db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .selectAll('grades')
        .where('grade_items.activity_id', '=', activityId)
        .where('grades.user_id', '=', of.id)
        .executeTakeFirst(),
    events: (name: string) => db.selectFrom('audit_events').selectAll().where('name', '=', name).orderBy('id').execute(),
    filesOf: (id: number, collection = 'work') =>
      db.selectFrom('files').selectAll().where('attachable_type', '=', 'submission').where('attachable_id', '=', id).where('collection', '=', collection).orderBy('id').execute(),
    done: async () => (await db.selectFrom('activity_completions').select('user_id').where('activity_id', '=', activityId).orderBy('user_id').execute()).map((row) => row.user_id),

    /* Through the services, as a click of somebody else would do it */
    async mark(work: Pick<submissions.Work, 'id'>, points: number | null, feedback: string | null = null, by = teacher, more: Parameters<typeof submissions.mark>[5] = {}) {
      const { ctx, task } = await taskFor(by)
      await submissions.mark(ctx, task, await submissions.findWork(ctx, work.id), points, feedback, more)
    },
    async giveBack(work: Pick<submissions.Work, 'id'>, note = 'Again please') {
      const { ctx, task } = await taskFor(teacher)
      await submissions.reopen(ctx, task, await submissions.findWork(ctx, work.id), note)
    },
    async extend(user: User, until: Date | null) {
      const { ctx, task } = await taskFor(teacher)
      await submissions.extend(ctx, task, user.id, until)
    },

    /* The API, with the fields that most tests do not care about */
    home: (user: User) => t.as(user).assignments.home({ activityId }),
    mine: async (user: User) => {
      const { student } = await t.as(user).assignments.home({ activityId })
      if (!student) throw new Error('This person has no page of a student here.')
      return student
    },
    save: (user: User, body: string | null, uploads: string[] = []) => t.as(user).assignments.save({ activityId, body, uploads, statement: false }),
    submit: (user: User, statement = false) => t.as(user).assignments.submit({ activityId, statement }),
    /** Writes a draft and sends it. */
    async handIn(user: User, body: string | null, uploads: string[] = []) {
      await t.as(user).assignments.save({ activityId, body, uploads, statement: true })
      return t.as(user).assignments.submit({ activityId, statement: true })
    },
    sendNewer: (user: User, body: string | null, given: Partial<Input<'sendNewer'>> = {}) =>
      t.as(user).assignments.sendNewer({ activityId, body, uploads: [], keep: [], statement: false, ...given }),
    upload: (user: User, name: string, content: string | Buffer = name) => t.http(user).upload(name, content),
    list: (user: User, given: Partial<Input<'list'>> = {}) =>
      t.as(user).assignments.list({ ...scope, show: 'all', allocated: '', first: '', last: '', sort: 'name', dir: 'asc', page: 1, perPage: 10, ...given }),
    grader: (user: User, target: Target, show: Input<'grader'>['show'] = 'all') => t.as(user).assignments.grader({ target, show }),
    /** Marks in the grader. */
    give: (user: User, target: Target, given: Partial<Input<'mark'>>) =>
      t.as(user).assignments.mark({ target, points: null, feedback: '', uploads: [], picks: {}, state: null, wholeGroup: true, ...given }),
    apply: (user: User, keys: (number | string)[] | null, action: Input<'change'>['action']) =>
      t.as(user).assignments.change({ ...scope, keys: keys?.map(String) ?? null, action }),
  }
}

export type Target = { submissionId: number } | { activityId: number; key: string }
export type Class = Awaited<ReturnType<typeof makeClass>>

/** The fields that are wrong, with their messages. */
export async function wrong(call: Promise<unknown>): Promise<Record<string, string>> {
  const error = await call.then(
    () => null,
    (error: unknown) => error,
  )
  if (!(error instanceof TRPCError)) throw new Error('This was accepted.', { cause: error })
  const { cause } = error
  if (cause instanceof FieldErrors) return cause.fields
  if (cause && 'issues' in cause) return Object.fromEntries((cause.issues as { path: PropertyKey[]; message: string }[]).map((issue) => [issue.path.join('.'), issue.message]))
  throw error
}

/** The call is refused with this status. */
export async function refused(call: Promise<unknown>, status: 401 | 403 | 404): Promise<void> {
  const error = await call.then(
    () => null,
    (error: unknown) => error,
  )
  expect(error instanceof TRPCError ? getHTTPStatusCodeFromError(error) : error).toBe(status)
}

/** How many questions the database gets while this is done. */
export async function queries(work: () => Promise<unknown>): Promise<number> {
  const spy = vi.spyOn(pg.Client.prototype, 'query')
  await work()
  const count = spy.mock.calls.length
  spy.mockRestore()
  return count
}
