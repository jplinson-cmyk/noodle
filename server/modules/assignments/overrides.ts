import type { z } from 'zod'
import type { overrideDates } from '../../../shared/assignments.ts'
import { audit } from '../../core/audit.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { students } from '../../core/gradebook.ts'
import { groupsIn, inOrder } from '../../core/groups.ts'
import { time } from '../../core/time.ts'
import { findOwnTask, type Task } from './task.ts'

/** Other dates or attempts for one student or one group. */

export type For = 'user' | 'group'
const columnOf = { user: 'user_id', group: 'group_id' } as const

/** The students or groups of this course. */
async function people(ctx: PersonContext, { course }: Task, kind: For): Promise<{ id: number; name: string }[]> {
  const all = kind === 'user' ? await students(ctx, course) : await groupsIn(ctx, { course_id: course.id, grouping_id: null })
  return all.map(({ id, name }) => ({ id, name }))
}

export async function overrides(ctx: PersonContext, activityId: number, kind: For) {
  const task = await findOwnTask(ctx, activityId)
  const { activity, assignment, course } = task
  const rows = await ctx.db
    .selectFrom('assignment_overrides as own')
    .leftJoin('users', 'users.id', 'own.user_id')
    .leftJoin('groups', 'groups.id', 'own.group_id')
    .select((eb) => [
      'own.id',
      'own.user_id',
      'own.group_id',
      'own.opens_at',
      'own.due_at',
      'own.closes_at',
      'own.max_attempts',
      eb.fn.coalesce('users.name', 'groups.name').as('name'),
    ])
    .where('own.activity_id', '=', activityId)
    .where(`own.${columnOf[kind]}`, 'is not', null)
    .execute()
  const taken = new Set(rows.map((row) => row[columnOf[kind]]))
  return {
    title: activity.title,
    courseId: course.id,
    normal: { opens_at: activity.opens_at, due_at: activity.due_at, closes_at: activity.closes_at, max_attempts: assignment.max_attempts },
    /** Who can still get one. */
    people: (await people(ctx, task, kind)).filter((one) => !taken.has(one.id)),
    overrides: await Promise.all(
      inOrder(rows.map((row) => ({ ...row, name: row.name ?? '' }))).map(async ({ id, name, opens_at, due_at, closes_at, max_attempts }) => ({
        id,
        name,
        opens_at,
        due_at,
        closes_at,
        max_attempts,
        /** For the form, in the reader's own time zone. */
        typed: {
          opens_at: (await time.forInput(ctx, opens_at)) || null,
          due_at: (await time.forInput(ctx, due_at)) || null,
          closes_at: (await time.forInput(ctx, closes_at)) || null,
          max_attempts,
        },
      })),
    ),
  }
}

/** id null adds one. Who it is for does not change afterwards. */
type Given = z.infer<typeof overrideDates> & { activityId: number; kind: For; id: number | null; who: number | null }

export async function saveOverride(ctx: PersonContext, { activityId, kind, id, who, ...typed }: Given): Promise<void> {
  const task = await findOwnTask(ctx, activityId)
  const { activity, course } = task
  const values = {
    opens_at: await time.toUtc(ctx, typed.opens_at, 'opens_at'),
    due_at: await time.toUtc(ctx, typed.due_at, 'due_at'),
    closes_at: await time.toUtc(ctx, typed.closes_at, 'closes_at'),
    max_attempts: typed.max_attempts,
  }

  await inTransaction(ctx, async (ctx) => {
    const own = id === null ? await newOne(ctx, task, kind, who) : found(await find(ctx, activityId, id))
    // The dates that will hold for them: those of the assignment where nothing else is set.
    const opens = values.opens_at ?? activity.opens_at
    const due = values.due_at ?? activity.due_at
    const closes = values.closes_at ?? activity.closes_at
    if (opens && due && due <= opens) fieldErrors({ due_at: 'The due date must be after the start date.' })
    if (opens && closes && closes <= opens) fieldErrors({ closes_at: 'The cut-off date must be after the start date.' })
    if (due && closes && closes < due) fieldErrors({ closes_at: 'The cut-off date cannot be before the due date.' })
    if (Object.values(values).every((value) => value === null)) fieldErrors({ who: 'Change at least one setting, or there is nothing to override.' })

    const now = new Date()
    if (id !== null) {
      await ctx.db
        .updateTable('assignment_overrides')
        .set({ ...values, updated_at: now })
        .where('id', '=', id)
        .execute()
    } else {
      const added = await ctx.db
        .insertInto('assignment_overrides')
        .values({ ...values, ...own, activity_id: activityId, created_at: now, updated_at: now })
        .onConflict((conflict) => conflict.doNothing())
        .returning('id')
        .executeTakeFirst()
      if (!added) fieldErrors({ who: thereIsOne })
    }
    // The rights remember the dates of each person.
    ctx.memo.clear()
    await audit(ctx, 'assignment.override_saved', { subject: ['activity', activityId], courseId: course.id, data: own })
  })
}

export async function deleteOverride(ctx: PersonContext, activityId: number, id: number): Promise<void> {
  const { course } = await findOwnTask(ctx, activityId)
  await inTransaction(ctx, async (ctx) => {
    const own = found(await find(ctx, activityId, id))
    await ctx.db.deleteFrom('assignment_overrides').where('id', '=', id).execute()
    ctx.memo.clear()
    await audit(ctx, 'assignment.override_deleted', { subject: ['activity', activityId], courseId: course.id, data: own })
  })
}

const thereIsOne = 'There is already an override for them. Edit that one.'
type Whose = { user_id: number | null; group_id: number | null }

const find = ({ db }: PersonContext, activityId: number, id: number): Promise<Whose | undefined> =>
  db.selectFrom('assignment_overrides').select(['user_id', 'group_id']).where('id', '=', id).where('activity_id', '=', activityId).executeTakeFirst()

async function newOne(ctx: PersonContext, task: Task, kind: For, who: number | null): Promise<Whose> {
  if (who === null) return fieldErrors({ who: kind === 'user' ? 'Choose a student.' : 'Choose a group.' })
  found((await people(ctx, task, kind)).find((one) => one.id === who))
  const old = await ctx.db.selectFrom('assignment_overrides').select('id').where('activity_id', '=', task.activity.id).where(columnOf[kind], '=', who).executeTakeFirst()
  if (old) fieldErrors({ who: thereIsOne })
  return { user_id: null, group_id: null, [columnOf[kind]]: who }
}
