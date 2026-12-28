import { type Expression, type SqlBool, sql } from 'kysely'
import type { ChoiceSettings } from '../../../shared/resources.ts'
import type { Activity } from '../../core/activities.ts'
import { forget, record } from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { groupMode, groupsIn, limit } from '../../core/groups.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { courseOf } from './common.ts'

/** The only writer of choice_answers. Callers ask for the right first. */

export type Settings = Omit<ChoiceSettings, 'options'>

export const defaults: Settings = {
  layout: 'vertical',
  allow_update: false,
  multiple: false,
  limit_answers: false,
  publish: 'never',
  show_names: false,
  show_unanswered: false,
  include_inactive: false,
}

export const settingsOf = async (ctx: Context, activityId: number): Promise<Settings> =>
  ((await ctx.db
    .selectFrom('choices')
    .select(['layout', 'allow_update', 'multiple', 'limit_answers', 'publish', 'show_names', 'show_unanswered', 'include_inactive'])
    .where('activity_id', '=', activityId)
    .executeTakeFirst()) as Settings | undefined) ?? defaults

export const optionsOf = (ctx: Context, activityId: number) =>
  ctx.db.selectFrom('choice_options').select(['id', 'text', 'max_answers']).where('activity_id', '=', activityId).orderBy('position').orderBy('id').execute()

export const picksOf = async (ctx: Context, activityId: number, userId: number): Promise<number[]> =>
  (await ctx.db.selectFrom('choice_answers').select('choice_option_id').where('activity_id', '=', activityId).where('user_id', '=', userId).execute()).map(
    (answer) => answer.choice_option_id,
  )

/** One change to the answers at a time, or two people who take the last place both find it free. */
const change = <Value>(ctx: PersonContext, activityId: number, work: (ctx: PersonContext) => Promise<Value>): Promise<Value> =>
  inTransaction(ctx, async (ctx) => {
    await ctx.db.selectFrom('choices').select('activity_id').where('activity_id', '=', activityId).forUpdate().execute()
    return work(ctx)
  })

/**
 * The options that have no place left for one of these people, or with `over` those that have more answers than places. In an activity with
 * groups a limit counts for each group on its own, and somebody in several groups takes a place in all of them. People without a group share the whole limit.
 */
async function fullFor(ctx: Context, activity: Activity, userIds: number[], over = false): Promise<Set<number>> {
  if (!(await settingsOf(ctx, activity.id)).limit_answers) return new Set()
  const groups = groupMode(activity, await courseOf(ctx, activity)) === 'none' ? [] : await groupsIn(ctx, activity)
  const { rows } = await sql<{ id: number }>`
    select distinct choice_options.id
    from choice_options cross join (
      select distinct group_members.group_id
      from unnest(${userIds}::bigint[]) as people(id)
      left join group_members on group_members.user_id = people.id and group_members.group_id = ${oneOf(groups.map((group) => group.id))}
    ) theirs
    where choice_options.activity_id = ${activity.id} and choice_options.max_answers > 0 and choice_options.max_answers + ${over ? 1 : 0} <= (
      select count(*) from choice_answers where choice_answers.choice_option_id = choice_options.id
        and (theirs.group_id is null or choice_answers.user_id in (select user_id from group_members where group_id = theirs.group_id)))`.execute(ctx.db)
  return new Set(rows.map((row) => row.id))
}

/** The options this person cannot pick any more. Nobody loses the place that they have. */
export async function closedTo(ctx: Context, activity: Activity, userId: number, picks: number[]): Promise<Set<number>> {
  return (await fullFor(ctx, activity, [userId])).difference(new Set(picks))
}

/** Replaces what this person picked. */
export async function savePicks(ctx: PersonContext, activity: Activity, ids: number[]): Promise<void> {
  const wrong = (message: string) => fieldErrors({ picked: message })
  await change(ctx, activity.id, async (ctx) => {
    const [settings, options, before] = [await settingsOf(ctx, activity.id), await optionsOf(ctx, activity.id), await picksOf(ctx, activity.id, ctx.user.id)]
    const picked = options.filter((option) => ids.includes(option.id))
    if (before.length > 0 && !settings.allow_update) wrong('You have already answered, and this choice cannot be changed.')
    if (picked.length === 0 || picked.length !== new Set(ids).size) wrong('Pick one of the options.')
    if (picked.length > 1 && !settings.multiple) wrong('Pick only one option.')
    const closed = await closedTo(ctx, activity, ctx.user.id, before)
    const full = picked.find((option) => closed.has(option.id))
    if (full) wrong(`"${full.text}" is full. Pick another one.`)

    const gone = before.filter((id) => !ids.includes(id))
    await ctx.db.deleteFrom('choice_answers').where('user_id', '=', ctx.user.id).where('choice_option_id', '=', oneOf(gone)).execute()
    const added = picked.filter((option) => !before.includes(option.id))
    if (added.length > 0) {
      const now = new Date()
      await ctx.db
        .insertInto('choice_answers')
        .values(added.map((option) => ({ activity_id: activity.id, choice_option_id: option.id, user_id: ctx.user.id, created_at: now, updated_at: now })))
        .execute()
    }
    await record(ctx, activity, ctx.user.id, 'submitted')
  })
}

/** which: a condition on choice_answers. Who has no answer left has not done the activity any more. */
export async function removeAnswers(ctx: PersonContext, activity: Activity, which: Expression<SqlBool>): Promise<void> {
  await change(ctx, activity.id, async (ctx) => {
    const gone = await ctx.db.deleteFrom('choice_answers').where('activity_id', '=', activity.id).where(which).returning('user_id').execute()
    if (activity.completion_rule !== 'submitted') return
    const left = await ctx.db.selectFrom('choice_answers').select('user_id').where('activity_id', '=', activity.id).execute()
    const without = new Set(gone.map((answer) => answer.user_id)).difference(new Set(left.map((answer) => answer.user_id)))
    await forget(ctx, activity, [...without])
  })
}

/** For staff, who may also change what people cannot change themselves. Somebody who has the option already only loses the other one. */
export async function moveAnswers(ctx: PersonContext, activity: Activity, which: Expression<SqlBool>, to: number): Promise<void> {
  await change(ctx, activity.id, async (ctx) => {
    const option = found((await optionsOf(ctx, activity.id)).find((one) => one.id === to))
    const mine = ctx.db.selectFrom('choice_answers').where('activity_id', '=', activity.id)
    const chosen = await mine.select(['id', 'user_id']).where('choice_option_id', '!=', to).where(which).orderBy('id').execute()
    const there = new Set((await mine.select('user_id').where('choice_option_id', '=', to).execute()).map((answer) => answer.user_id))
    const moved: { id: number; user_id: number }[] = []
    for (const answer of chosen) {
      if (!there.has(answer.user_id)) moved.push(answer)
      there.add(answer.user_id)
    }
    const extra = new Set(chosen).difference(new Set(moved))
    await ctx.db
      .deleteFrom('choice_answers')
      .where('id', '=', oneOf([...extra].map((answer) => answer.id)))
      .execute()
    await ctx.db
      .updateTable('choice_answers')
      .set({ choice_option_id: to, updated_at: new Date() })
      .where('id', '=', oneOf(moved.map((answer) => answer.id)))
      .execute()

    const people = moved.map((answer) => answer.user_id)
    if (people.length > 0 && (await fullFor(ctx, activity, people, true)).has(to)) fieldErrors({ to: `"${option.text}" has too few places left. Nobody was moved.` })
  })
}

const students = (courseId: number) => sql<number>`(
  select enrolments.user_id from enrolments join users on users.id = enrolments.user_id
  where enrolments.course_id = ${courseId} and enrolments.role = 'student' and users.suspended_at is null and ${isCurrent()})`

/** For .where() on choice_answers: those the reader may see counted. People who left the course are out, unless the choice counts them. */
export async function countable(ctx: Context, activity: Activity, groupId: number | null = null): Promise<Expression<SqlBool>> {
  const reach = await limit(ctx, activity, 'choice_answers.user_id', groupId)
  const { include_inactive } = await settingsOf(ctx, activity.id)
  return include_inactive ? reach : sql<SqlBool>`(${reach} and choice_answers.user_id in ${students(activity.course_id)})`
}

/** Every answer the reader may see counted, with the name of the person, in the order of the options. */
export async function answersIn(ctx: Context, activity: Activity, groupId: number | null = null) {
  return ctx.db
    .selectFrom('choice_answers')
    .innerJoin('users', 'users.id', 'choice_answers.user_id')
    .innerJoin('choice_options', 'choice_options.id', 'choice_answers.choice_option_id')
    .select(['choice_answers.id', 'choice_answers.user_id', 'choice_answers.choice_option_id', 'choice_answers.created_at', 'users.name', 'users.email', 'choice_options.text'])
    .where('choice_answers.activity_id', '=', activity.id)
    .where(await countable(ctx, activity, groupId))
    .orderBy('choice_options.position')
    .orderBy('choice_answers.id')
    .execute()
}

/** The names of the students in reach who have not answered. */
export async function withoutAnswer(ctx: Context, activity: Activity, groupId: number | null = null): Promise<string[]> {
  const people = await ctx.db
    .selectFrom('users')
    .select('name')
    .where(sql<SqlBool>`users.id in ${students(activity.course_id)}`)
    .where(await limit(ctx, activity, 'users.id', groupId))
    .where(sql<SqlBool>`users.id not in (select user_id from choice_answers where activity_id = ${activity.id})`)
    .orderBy('name')
    .orderBy('id')
    .execute()
  return people.map((person) => person.name)
}
