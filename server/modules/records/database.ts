import type { Selectable } from 'kysely'
import type { ZodError } from 'zod'
import type { RecordField } from '../../../shared/records.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import * as completion from '../../core/completion.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { choices, groupMode, mine } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { findCourse, me } from '../../rights/facts.ts'
import { activity as activityRights, allow, canTeach, record as rights } from '../../rights/index.ts'

export type RecordSet = Selectable<DB['record_sets']>
/** One database activity as somebody opens it. staff: teachers and assistants. */
export type Place = { activity: Activity; set: RecordSet; fields: RecordField[]; staff: boolean }

export const readFields = async (ctx: Context, activityId: number): Promise<RecordField[]> =>
  (await ctx.db
    .selectFrom('record_fields')
    .select(['id', 'type', 'name', 'description', 'is_required', 'choices'])
    .where('activity_id', '=', activityId)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')
    .execute()) as RecordField[]

/** change: nobody else changes anything here until the transaction ends, so two clicks at once cannot pass a limit. */
export async function openDatabase(ctx: Context, activityId: number, change = false): Promise<Place> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'database') missing()
  allow(await activityRights.view(ctx, activity))
  const set = await ctx.db
    .selectFrom('record_sets')
    .selectAll()
    .where('activity_id', '=', activityId)
    .$if(change, (query) => query.forUpdate())
    .executeTakeFirst()
  return { activity, set: found(set), fields: await readFields(ctx, activityId), staff: await activityRights.marksIn(ctx, activityId) }
}

/** For fields, templates and presets. */
export async function openToTeacher(ctx: Context, activityId: number, change = false): Promise<Place> {
  const place = await openDatabase(ctx, activityId, change)
  allow(await activityRights.update(ctx, place.activity))
  return place
}

export async function openToStaff(ctx: Context, activityId: number, change = false): Promise<Place> {
  const place = await openDatabase(ctx, activityId, change)
  allow(await rights.moderate(ctx, place.activity))
  return place
}

/** What a schema found, as the form shows it: the first problem of each field. */
export const failed = ({ issues }: ZodError): never => fieldErrors(Object.fromEntries(issues.toReversed().map((issue) => [issue.path.join('.'), issue.message])))

// ---- Groups

const plainGroups = (groups: { id: number; name: string }[]) => groups.map(({ id, name }) => ({ id, name }))

/** The group menu of the list. Null when this activity has no groups. */
export async function groupMenu(ctx: Context, { activity }: Place) {
  const course = found(await findCourse(ctx, activity.course_id))
  const mode = groupMode(activity, course)
  if (mode === 'none') return null
  return { mode, groups: plainGroups(await choices(ctx, activity)), everyone: mode === 'visible' || (await canTeach(ctx, course)) }
}

/** The groups this person can add an entry for. Staff may also leave the group empty, which means everyone. */
export async function groupsToAddFor(ctx: Context, { activity, staff }: Place, record: { group_id: number | null } | null = null) {
  const course = found(await findCourse(ctx, activity.course_id))
  const groups = plainGroups(groupMode(activity, course) === 'none' ? [] : staff ? await choices(ctx, activity) : await mine(ctx, activity, me(ctx)))
  // An entry keeps its group when its author has left that group.
  const own = record?.group_id ?? null
  if (own === null || groups.some((group) => group.id === own)) return groups
  return [...groups, await ctx.db.selectFrom('groups').select(['id', 'name']).where('id', '=', own).executeTakeFirstOrThrow()]
}

/** The group that somebody chose for an entry, when it is one of theirs. */
export async function groupFor(ctx: Context, place: Place, record: { group_id: number | null } | null, chosen: number | null): Promise<number | null> {
  const groups = await groupsToAddFor(ctx, place, record)
  if (chosen === null) {
    // The form does not ask when there is nothing to choose.
    if (place.staff || groups.length === 0) return null
    return groups.length === 1 && groups[0] ? groups[0].id : fieldErrors({ group: 'Choose a group.' })
  }
  return groups.some((group) => group.id === chosen) ? chosen : fieldErrors({ group: 'Choose a group from the list.' })
}

// ---- Completion

const needed = (set: Pick<RecordSet, 'entries_to_complete'>): number => Math.max(1, set.entries_to_complete)

/** People with enough entries for the rule "submitted". An entry counts before it is approved, too. */
export async function finished(ctx: Context, set: Pick<RecordSet, 'activity_id' | 'entries_to_complete'>, among?: number[]): Promise<number[]> {
  const rows = await ctx.db
    .selectFrom('records')
    .select('user_id')
    .where('activity_id', '=', set.activity_id)
    .where('deleted_at', 'is', null)
    .$if(among !== undefined, (query) => query.where('user_id', '=', oneOf(among ?? [])))
    .groupBy('user_id')
    .having((eb) => eb.fn.countAll(), '>=', needed(set))
    .execute()
  return rows.map((row) => row.user_id)
}

/** After entries of these people were added or deleted. */
export async function settle(ctx: Context, { activity, set }: Place, authors: number[]): Promise<void> {
  if (activity.completion_rule !== 'submitted') return
  const done = await finished(ctx, set, authors)
  await completion.record(ctx, activity, done, 'submitted')
  await completion.forget(
    ctx,
    activity,
    authors.filter((id) => !done.includes(id)),
  )
}

/** How many more entries complete the activity for the one who asks. */
export async function missingToComplete(ctx: Context, { activity, set }: Place): Promise<number> {
  if (activity.completion_rule !== 'submitted' || !(await activityRights.learnsWithin(ctx, activity.id))) return 0
  return Math.max(0, needed(set) - (await rights.countMine(ctx, activity.id)))
}
