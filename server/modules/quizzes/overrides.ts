import { hash } from 'bcryptjs'
import { type SqlBool, sql } from 'kysely'
import type { OverrideInput } from '../../../shared/quizzes.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { students } from '../../core/gradebook.ts'
import { groupsIn, inOrder } from '../../core/groups.ts'
import { time } from '../../core/time.ts'
import { retime } from './attempts.ts'
import { courseOf, quizOf } from './rows.ts'

/** Other dates, limits or a password for one student or one group. */

export type For = 'user' | 'group'
const columnOf = { user: 'user_id', group: 'group_id' } as const

/** The students or groups of this course. */
async function people(ctx: Context, activity: Activity, kind: For): Promise<{ id: number; name: string }[]> {
  const all = kind === 'user' ? await students(ctx, await courseOf(ctx, activity)) : await groupsIn(ctx, { course_id: activity.course_id, grouping_id: null })
  return all.map(({ id, name }) => ({ id, name }))
}

export async function overrides(ctx: PersonContext, activity: Activity, kind: For) {
  const [quiz, everyone, rows] = await Promise.all([
    quizOf(ctx, activity.id),
    people(ctx, activity, kind),
    ctx.db
      .selectFrom('quiz_overrides as own')
      .leftJoin('users', 'users.id', 'own.user_id')
      .leftJoin('groups', 'groups.id', 'own.group_id')
      .select(['own.id', 'own.user_id', 'own.group_id', 'own.opens_at', 'own.due_at', 'own.closes_at', 'own.time_limit_minutes as minutes', 'own.max_attempts as attempts'])
      .select((eb) => [sql<boolean>`own.password is not null`.as('has_password'), eb.fn.coalesce('users.name', 'groups.name').as('name')])
      .where('own.activity_id', '=', activity.id)
      .where(`own.${columnOf[kind]}`, 'is not', null)
      .execute(),
  ])
  const taken = new Set(rows.map((row) => row[columnOf[kind]]))
  return {
    normal: {
      opens_at: activity.opens_at,
      due_at: activity.due_at,
      closes_at: activity.closes_at,
      minutes: quiz.time_limit_minutes,
      attempts: quiz.max_attempts,
      has_password: quiz.password !== null,
    },
    /** Who can still get one. */
    people: everyone.filter((one) => !taken.has(one.id)),
    overrides: await Promise.all(
      inOrder(rows.map(({ user_id: _, group_id: __, name, ...row }) => ({ ...row, name: name ?? '' }))).map(async (row) => ({
        ...row,
        /** For the form, in the reader's own time zone. */
        typed: {
          opens_at: (await time.forInput(ctx, row.opens_at)) || null,
          due_at: (await time.forInput(ctx, row.due_at)) || null,
          closes_at: (await time.forInput(ctx, row.closes_at)) || null,
        },
      })),
    ),
  }
}

/** id: null adds one. Who it is for does not change afterwards. */
export async function saveOverride(ctx: PersonContext, activity: Activity, kind: For, id: number | null, { who, password, drop_password, ...typed }: OverrideInput): Promise<void> {
  const values = {
    opens_at: await time.toUtc(ctx, typed.opens_at, 'opens_at'),
    due_at: await time.toUtc(ctx, typed.due_at, 'due_at'),
    closes_at: await time.toUtc(ctx, typed.closes_at, 'closes_at'),
    time_limit_minutes: typed.minutes,
    max_attempts: typed.attempts,
  }

  await inTransaction(ctx, async (ctx) => {
    const old = id === null ? null : found(await find(ctx, activity.id, id))
    const own = old ? { user_id: old.user_id, group_id: old.group_id } : await newOne(ctx, activity, kind, who)
    checkDates(activity, values)
    // It stays until it is replaced or removed.
    const secret = password !== '' ? await hash(password, 12) : drop_password ? null : (old?.password ?? null)
    const row = { ...values, password: secret, updated_at: new Date() }
    if ([...Object.values(values), secret].every((value) => value === null)) fieldErrors({ who: 'Change at least one setting, or there is nothing to override.' })

    if (old) {
      await ctx.db.updateTable('quiz_overrides').set(row).where('id', '=', old.id).execute()
    } else {
      const added = await ctx.db
        .insertInto('quiz_overrides')
        .values({ ...row, ...own, activity_id: activity.id, created_at: row.updated_at })
        .onConflict((conflict) => conflict.doNothing())
        .returning('id')
        .executeTakeFirst()
      if (!added) fieldErrors({ who: thereIsOne })
    }
    await changed(ctx, activity, own, 'quiz.override_saved')
  })
}

export async function deleteOverride(ctx: PersonContext, activity: Activity, id: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const { user_id, group_id } = found(await find(ctx, activity.id, id))
    await ctx.db.deleteFrom('quiz_overrides').where('id', '=', id).execute()
    await changed(ctx, activity, { user_id, group_id }, 'quiz.override_deleted')
  })
}

type Whose = { user_id: number | null; group_id: number | null }

/** An attempt that is running now ends when the new times say. */
async function changed(ctx: Context, activity: Activity, own: Whose, event: string): Promise<void> {
  // The rights remember the dates of each person.
  ctx.memo.clear()
  await audit(ctx, event, { subject: ['activity', activity.id], courseId: activity.course_id, data: own })
  const theirs =
    own.user_id === null
      ? sql<SqlBool>`quiz_attempts.user_id in (select user_id from group_members where group_id = ${own.group_id})`
      : sql<SqlBool>`quiz_attempts.user_id = ${own.user_id}`
  await retime(ctx, activity, theirs)
}

/** The dates that will hold for them, with those of the quiz where nothing else is set. */
function checkDates(activity: Activity, values: Pick<Activity, 'opens_at' | 'due_at' | 'closes_at'>): void {
  const opens = values.opens_at ?? activity.opens_at
  const due = values.due_at ?? activity.due_at
  const closes = values.closes_at ?? activity.closes_at
  if (opens && closes && closes <= opens) fieldErrors({ closes_at: 'The quiz must close after it opens.' })
  if (opens && due && due < opens) fieldErrors({ due_at: 'The due date must be after the open date.' })
  if (due && closes && due > closes) fieldErrors({ due_at: 'The due date must be before the close date.' })
}

const thereIsOne = 'There is already an override for them. Edit that one.'

const find = (ctx: Context, activityId: number, id: number) =>
  ctx.db.selectFrom('quiz_overrides').select(['id', 'user_id', 'group_id', 'password']).where('id', '=', id).where('activity_id', '=', activityId).forUpdate().executeTakeFirst()

async function newOne(ctx: Context, activity: Activity, kind: For, who: number | null): Promise<Whose> {
  if (who === null) return fieldErrors({ who: kind === 'user' ? 'Choose a student.' : 'Choose a group.' })
  const old = await ctx.db.selectFrom('quiz_overrides').select('id').where('activity_id', '=', activity.id).where(columnOf[kind], '=', who).executeTakeFirst()
  if (old) fieldErrors({ who: thereIsOne })
  found((await people(ctx, activity, kind)).find((one) => one.id === who))
  return { user_id: null, group_id: null, [columnOf[kind]]: who }
}
