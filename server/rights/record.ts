import type { Expression, ExpressionBuilder, SqlBool } from 'kysely'
import { type Context, once } from '../core/context.ts'
import { groupMode, mine, visibleGroups } from '../core/groups.ts'
import type { DB } from '../db/types.ts'
import { marksIn, triesRoleIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { type ActivityRow, findActivity, findCourse, finder, isFuture, isPast, me, type Row } from './facts.ts'

type RecordRow = Row<'records', 'id' | 'activity_id' | 'user_id' | 'group_id' | 'is_approved' | 'deleted_at'>

const findSet = finder('record set', (ctx, ids) =>
  ctx.db
    .selectFrom('record_sets')
    .select(['activity_id as id', 'needs_approval', 'edit_approved', 'allows_comments', 'entries_to_view', 'max_entries', 'read_only_from', 'read_only_until'])
    .where('activity_id', 'in', ids)
    .execute(),
)

/** Between these dates students may look but not add or change entries. */
export const isReadOnly = (set: Row<'record_sets', 'read_only_from' | 'read_only_until'>): boolean =>
  (set.read_only_from !== null || set.read_only_until !== null) && !isFuture(set.read_only_from) && !isPast(set.read_only_until)

/** How many entries the reader has here. */
export const countMine = (ctx: Context, activityId: number): Promise<number> =>
  once(ctx, `my records ${activityId}`, async () => {
    const { count } = await ctx.db
      .selectFrom('records')
      .select((e) => e.fn.countAll<number>().as('count'))
      .where('activity_id', '=', activityId)
      .where('user_id', '=', me(ctx))
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow()
    return count
  })

/** How many more entries this student must add before the others' entries open. */
export async function missingToView(ctx: Context, activityId: number): Promise<number> {
  const needed = (await findSet(ctx, activityId))?.entries_to_view ?? 0
  return needed === 0 || (await marksIn(ctx, activityId)) ? 0 : Math.max(0, needed - (await countMine(ctx, activityId)))
}

/** What decides which entries of an activity the reader may see. groupIds null means every group. */
const sight = (ctx: Context, activity: ActivityRow) =>
  once(ctx, `sight of records ${activity.id}`, async () => {
    const [groups, staff, missing, set] = await Promise.all([visibleGroups(ctx, activity), marksIn(ctx, activity.id), missingToView(ctx, activity.id), findSet(ctx, activity.id)])
    return { groupIds: groups?.map((group) => group.id) ?? null, ownOnly: missing > 0, approvedOnly: !staff && set?.needs_approval === true }
  })

/**
 * For .where() on 'records': the entries of this activity that the reader may see. An entry without a group is for
 * everyone. Students see their own entries always, others' once they are approved and once they have added enough
 * entries themselves.
 */
export async function visible(ctx: Context, activity: ActivityRow): Promise<(e: ExpressionBuilder<DB, 'records'>) => Expression<SqlBool>> {
  const { groupIds, ownOnly, approvedOnly } = await sight(ctx, activity)
  return (e) => {
    const own = e('records.user_id', '=', me(ctx))
    const here = [e('records.activity_id', '=', activity.id), e('records.deleted_at', 'is', null)]
    if (ownOnly) return e.and([...here, own])
    const inGroups = groupIds?.length ? [e('records.group_id', 'in', groupIds)] : []
    return e.and([
      ...here,
      ...(groupIds ? [e.or([own, e('records.group_id', 'is', null), ...inGroups])] : []),
      ...(approvedOnly ? [e.or([own, e('records.is_approved', '=', true)])] : []),
    ])
  }
}

export async function view(ctx: Context, record: RecordRow): Promise<Answer> {
  const activity = record.deleted_at === null ? await findActivity(ctx, record.activity_id) : undefined
  if (!activity) return 'missing'
  const seen = await within.view(ctx, activity.id)
  if (seen !== 'yes' || record.user_id === me(ctx)) return seen
  const { groupIds, ownOnly, approvedOnly } = await sight(ctx, activity)
  return knownIf(!ownOnly && (groupIds === null || record.group_id === null || groupIds.includes(record.group_id)) && (!approvedOnly || record.is_approved))
}

export async function create(ctx: Context, activity: ActivityRow): Promise<Answer> {
  if ((await moderate(ctx, activity)) === 'yes') return 'yes'
  const allowed = await contribute(ctx, activity)
  if (allowed !== 'yes') return allowed
  const [set, course] = await Promise.all([findSet(ctx, activity.id), findCourse(ctx, activity.course_id)])
  if (set && set.max_entries > 0 && (await countMine(ctx, activity.id)) >= set.max_entries) return { no: 'You have added the most entries allowed here.' }
  if (course && groupMode(activity, course) !== 'none' && (await mine(ctx, activity, me(ctx))).length === 0) {
    return { no: 'You are not in a group, so you cannot add entries.' }
  }
  return 'yes'
}

/** Change or delete an entry. */
export async function update(ctx: Context, record: RecordRow): Promise<Answer> {
  const seen = await view(ctx, record)
  if (seen !== 'yes' || (await marksIn(ctx, record.activity_id))) return seen
  if (record.user_id !== me(ctx)) return 'no'
  const allowed = await contribute(ctx, { id: record.activity_id })
  if (allowed !== 'yes') return allowed
  const set = await findSet(ctx, record.activity_id)
  return set?.needs_approval && record.is_approved && !set.edit_approved ? { no: 'This entry is approved, so it can no longer be changed or deleted.' } : 'yes'
}
export { update as delete }

export async function comment(ctx: Context, record: RecordRow): Promise<Answer> {
  const seen = await view(ctx, record)
  if (seen !== 'yes') return seen
  if (!(await findSet(ctx, record.activity_id))?.allows_comments) return 'no'
  return (await marksIn(ctx, record.activity_id)) ? 'yes' : contribute(ctx, { id: record.activity_id })
}

/** Your own comment, or any for staff. */
export const deleteComment = (ctx: Context, record: RecordRow, by: Row<'record_comments', 'user_id'>): Promise<Answer> =>
  by.user_id === me(ctx) ? comment(ctx, record) : moderate(ctx, { id: record.activity_id })

/** Approve, change and delete anyone's entries, import and export. Teachers and assistants. */
export async function moderate(ctx: Context, activity: Pick<ActivityRow, 'id'>): Promise<Answer> {
  if (!(await findSet(ctx, activity.id))) return 'missing'
  const seen = await within.view(ctx, activity.id)
  return seen !== 'yes' || (await marksIn(ctx, activity.id)) ? seen : 'no'
}

/** A student may add or change something here at this moment. */
export async function contribute(ctx: Context, activity: Pick<ActivityRow, 'id'>): Promise<Answer> {
  const set = await findSet(ctx, activity.id)
  if (!set) return 'missing'
  const open = await within.participate(ctx, activity.id)
  if (await triesRoleIn(ctx, activity.id)) return { no: 'You are trying out another role, so nothing you add would be saved.' }
  if (open !== 'yes') return open
  return isReadOnly(set) ? { no: 'Entries can only be read at the moment.' } : 'yes'
}
