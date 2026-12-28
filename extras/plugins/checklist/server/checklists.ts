import { type SqlBool, sql } from 'kysely'
import type { Activity } from '../../../../server/core/activities.ts'
import { forget, record, tracksCompletion } from '../../../../server/core/completion.ts'
import { type Context, inTransaction } from '../../../../server/core/context.ts'
import { found, refuse } from '../../../../server/core/errors.ts'
import { oneOf } from '../../../../server/core/standing.ts'
import { type ItemRow, tables } from './tables.ts'

/** What is on a list, what is ticked and who is done. The only writer of checklist_ticks. Callers ask for the right first. */

/** Whose ticks: the column of checklist_ticks. */
export type By = 'by_student' | 'by_teacher'
export type WhoTicks = 'student' | 'teacher' | 'both'

/** The tick that makes an item done. */
export const counts = (who: WhoTicks): By => (who === 'student' ? 'by_student' : 'by_teacher')
export const takes = (who: WhoTicks, by: By): boolean => who === 'both' || by === counts(who)

export const whoTicksIn = async (ctx: Context, { id }: Pick<Activity, 'id'>): Promise<WhoTicks> =>
  (await tables(ctx).selectFrom('checklist_lists').select('who_ticks').where('activity_id', '=', id).executeTakeFirst())?.who_ticks ?? 'student'

/** linked: the activity that ticks the item. Null when it is gone or keeps no completion: then people tick it. */
export type ListItem = ItemRow & { linked: { id: number; title: string } | null }

export async function itemsOf(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>): Promise<ListItem[]> {
  const course = found(await ctx.db.selectFrom('courses').select('completion_enabled').where('id', '=', activity.course_id).executeTakeFirst())
  const tracks = await tracksCompletion(ctx, course)
  const rows = await tables(ctx)
    .selectFrom('checklist_items as item')
    .leftJoin('activities as linked', (join) =>
      join.onRef('linked.id', '=', 'item.linked_activity_id').on('linked.completion_rule', '!=', 'none').on('linked.deleted_at', 'is', null),
    )
    .selectAll('item')
    .select(['linked.id as linkedId', 'linked.title as linkedTitle'])
    .where('item.activity_id', '=', activity.id)
    .orderBy('item.position')
    .orderBy('item.id')
    .execute()
  return rows.map(({ linkedId, linkedTitle, ...item }) => ({ ...item, linked: tracks && linkedId !== null ? { id: linkedId, title: linkedTitle ?? '' } : null }))
}

export type Tick = { by_student: Date | null; by_teacher: Date | null; teacher: string | null }
/** By item. */
export type Ticks = Map<number, Tick>

/** What is ticked, by person. The tick of a linked item is made up here from the completion of its activity, and never saved. */
export async function ticksOf(ctx: Context, items: ListItem[], userIds: number[]): Promise<(userId: number) => Ticks> {
  const ticked = new Map<number, Ticks>(userIds.map((id) => [id, new Map()]))
  const linked = items.filter((item) => item.linked)
  const byHand = await tables(ctx)
    .selectFrom('checklist_ticks as tick')
    .leftJoin('users as teacher', 'teacher.id', 'tick.teacher_id')
    .select(['tick.checklist_item_id', 'tick.user_id', 'tick.by_student', 'tick.by_teacher', 'teacher.name as teacher'])
    .where('tick.checklist_item_id', '=', oneOf(items.filter((item) => !item.linked).map((item) => item.id)))
    .where('tick.user_id', '=', oneOf(userIds))
    .execute()
  for (const { user_id, checklist_item_id, ...tick } of byHand) ticked.get(user_id)?.set(checklist_item_id, tick)

  if (linked.length > 0) {
    const finished = await ctx.db
      .selectFrom('activity_completions')
      .select(['activity_id', 'user_id', 'completed_at'])
      .where('activity_id', '=', oneOf(linked.map((item) => item.linked?.id ?? 0)))
      .where('user_id', '=', oneOf(userIds))
      .execute()
    for (const { activity_id, user_id, completed_at } of finished) {
      for (const item of linked) if (item.linked?.id === activity_id) ticked.get(user_id)?.set(item.id, { by_student: completed_at, by_teacher: completed_at, teacher: null })
    }
  }
  return (userId) => ticked.get(userId) ?? new Map()
}

/** How far one person is with what must be done, or with what may be done when nothing must. */
export function progress(items: ListItem[], ticks: Ticks, by: By): { done: number; all: number } {
  const must = items.filter((item) => item.kind === 'must')
  const counted = must.length > 0 ? must : items.filter((item) => item.kind === 'may')
  return { done: counted.filter((item) => ticks.get(item.id)?.[by]).length, all: counted.length }
}

/** Who has the tick that counts on everything they must do: of these people, or of everybody. Nobody is done with a list without such an item. */
export async function doneBy(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>, userIds?: number[]): Promise<number[]> {
  const must = (await itemsOf(ctx, activity)).filter((item) => item.kind === 'must')
  const byHand = must.filter((item) => !item.linked).map((item) => item.id)
  const linked = [...new Set(must.flatMap((item) => item.linked?.id ?? []))]
  const by = counts(await whoTicksIn(ctx, activity))
  const among = userIds ? sql<SqlBool>`user_id = ${oneOf(userIds)}` : sql<SqlBool>`true`

  const found: number[][] = []
  if (byHand.length > 0) {
    const rows = await tables(ctx)
      .selectFrom('checklist_ticks')
      .select('user_id')
      .where('checklist_item_id', '=', oneOf(byHand))
      .where(by, 'is not', null)
      .where(among)
      .groupBy('user_id')
      .having(sql<number>`count(*)`, '=', byHand.length)
      .execute()
    found.push(rows.map((row) => row.user_id))
  }
  if (linked.length > 0) {
    const rows = await ctx.db
      .selectFrom('activity_completions')
      .select('user_id')
      .where('activity_id', '=', oneOf(linked))
      .where(among)
      .groupBy('user_id')
      .having(sql<number>`count(*)`, '=', linked.length)
      .execute()
    found.push(rows.map((row) => row.user_id))
  }
  const [first = [], second] = found
  return second ? first.filter((id) => second.includes(id)) : first
}

/** The first tick stays when two people tick the same, so its date and its teacher do too. */
export async function tick(ctx: Context, activity: Activity, { itemId, userId, on, by }: { itemId: number; userId: number; on: boolean; by: By }): Promise<void> {
  if (!takes(await whoTicksIn(ctx, activity), by)) refuse()
  await inTransaction(ctx, async (ctx) => {
    const db = tables(ctx)
    // Shared: students do not wait for each other, but somebody who removes the item waits for this tick.
    const row = db.selectFrom('checklist_items').select('id').where('activity_id', '=', activity.id).where('kind', '!=', 'heading').where('id', '=', itemId)
    found(await row.forShare().executeTakeFirst())
    if ((await itemsOf(ctx, activity)).find((item) => item.id === itemId)?.linked) refuse()
    await oneByOne(ctx, activity, [userId])

    const old = await db
      .selectFrom('checklist_ticks')
      .select(['id', 'by_student', 'by_teacher'])
      .where('checklist_item_id', '=', itemId)
      .where('user_id', '=', userId)
      .executeTakeFirst()
    if (Boolean(old?.[by]) !== on) {
      const change = { [by]: on ? new Date() : null, ...(by === 'by_teacher' && { teacher_id: on ? (ctx.user?.id ?? null) : null }) }
      const other = old?.[by === 'by_student' ? 'by_teacher' : 'by_student']
      if (!old)
        await db
          .insertInto('checklist_ticks')
          .values({ checklist_item_id: itemId, user_id: userId, ...change })
          .execute()
      else if (on || other) await db.updateTable('checklist_ticks').set(change).where('id', '=', old.id).execute()
      else await db.deleteFrom('checklist_ticks').where('id', '=', old.id).execute()
    }
    await settle(ctx, activity, [userId])
  })
}

/** A linked activity was finished. A link can only go to another activity, so a list never waits for itself. */
export async function follow(ctx: Context, activityId: number, userIds: number[]): Promise<void> {
  const lists = await ctx.db
    .selectFrom('activities')
    .selectAll()
    .where('type', '=', 'checklist')
    .where('completion_rule', '=', 'submitted')
    .where('deleted_at', 'is', null)
    .where('id', '!=', activityId)
    .where('id', 'in', tables(ctx).selectFrom('checklist_items').select('activity_id').where('linked_activity_id', '=', activityId))
    .orderBy('id')
    .execute()
  for (const list of lists) await settle(ctx, list, userIds)
}

/** Brings the completion in line with the list: of these people, or of everybody after the items changed. */
export async function settle(ctx: Context, activity: Activity, userIds?: number[]): Promise<void> {
  if (activity.completion_rule !== 'submitted') return
  await inTransaction(ctx, async (ctx) => {
    await oneByOne(ctx, activity, userIds)
    const { finished, undone } = await outOfLine(ctx, activity, userIds)
    if (finished.length > 0) await record(ctx, activity, finished, 'submitted')
    if (undone.length > 0) await forget(ctx, activity, undone)
  })
}

/** Whose completion says something else than their list. What staff set by hand stays. */
export async function outOfLine(ctx: Context, activity: Activity, userIds?: number[]): Promise<{ finished: number[]; undone: number[] }> {
  const done = await doneBy(ctx, activity, userIds)
  let query = ctx.db.selectFrom('activity_completions').select(['user_id', 'set_by']).where('activity_id', '=', activity.id)
  if (userIds) query = query.where('user_id', '=', oneOf(userIds))
  const had = await query.execute()
  return {
    finished: done.filter((id) => !had.some((row) => row.user_id === id)),
    undone: had.filter((row) => row.set_by === null && !done.includes(row.user_id)).map((row) => row.user_id),
  }
}

/** Two ticks for one person at the same moment would each miss the other, and nobody would see that the list is done. */
async function oneByOne(ctx: Context, activity: Pick<Activity, 'course_id'>, userIds?: number[]): Promise<void> {
  let query = ctx.db.selectFrom('enrolments').select('id').where('course_id', '=', activity.course_id)
  if (userIds) query = query.where('user_id', '=', oneOf(userIds))
  await query.orderBy('user_id').forUpdate().execute()
}

/** The items of a list that people have ticked, with how many did. */
export const tickedItems = (ctx: Context, activityId: number): Promise<{ id: number; text: string; count: number }[]> =>
  tables(ctx)
    .selectFrom('checklist_items as item')
    .innerJoin('checklist_ticks as tick', 'tick.checklist_item_id', 'item.id')
    .select(['item.id', 'item.text', sql<number>`count(*)`.as('count')])
    .where('item.activity_id', '=', activityId)
    .groupBy('item.id')
    .orderBy('item.position')
    .execute()

export const deleteTicks = async (ctx: Context, itemIds: number[]): Promise<void> =>
  void (await tables(ctx).deleteFrom('checklist_ticks').where('checklist_item_id', '=', oneOf(itemIds)).execute())

/** What this person has ticked, for the copy of their own data. */
export async function ownChecklists(ctx: Context, userId: number) {
  const rows = await tables(ctx)
    .selectFrom('checklist_ticks as tick')
    .innerJoin('checklist_items as item', 'item.id', 'tick.checklist_item_id')
    .innerJoin('activities', 'activities.id', 'item.activity_id')
    .select(['activities.id', 'activities.title', 'activities.deleted_at', 'item.text', 'tick.by_student', 'tick.by_teacher'])
    .where('tick.user_id', '=', userId)
    .orderBy('tick.id')
    .execute()
  return [...Map.groupBy(rows, (row) => row.id).values()].map((ticks) => ({
    checklist: ticks[0]?.deleted_at === null ? ticks[0].title : null,
    items: ticks.map((tick) => ({ item: tick.text, ticked_by_you: tick.by_student, ticked_by_teacher: tick.by_teacher })),
  }))
}
