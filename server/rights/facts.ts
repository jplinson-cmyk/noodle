import type { Selectable } from 'kysely'
import { type Context, once } from '../core/context.ts'
import type { DB } from '../db/types.ts'

/**
 * What the rights need to know, each thing read once per request (ctx.memo), so asking about a list costs a few
 * queries, not one per row. After a change that the same request asks about again: ctx.memo.clear().
 */

type Batch<Row> = { ids: number[]; rows: Promise<Map<number, Row>> }

/** Finds rows by id. Everything asked in the same moment goes in one query. */
export function finder<Row extends { id: number }>(name: string, read: (ctx: Context, ids: number[]) => Promise<Row[]>) {
  const next = `${name}: next query`
  return (ctx: Context, id: number): Promise<Row | undefined> =>
    once(ctx, `${name} ${id}`, async () => {
      let batch = ctx.memo.get(next) as Batch<Row> | undefined
      if (!batch) {
        const ids: number[] = []
        const rows = new Promise<void>((go) => process.nextTick(go)).then(async () => {
          ctx.memo.delete(next)
          return new Map((await read(ctx, ids)).map((row) => [row.id, row]))
        })
        batch = { ids, rows }
        ctx.memo.set(next, batch)
      }
      batch.ids.push(id)
      return (await batch.rows).get(id)
    })
}

/** The same for several rows per id, such as the groups of a person. */
export function listFinder<Row>(name: string, read: (ctx: Context, ids: number[]) => Promise<(Row & { of: number })[]>) {
  const find = finder(name, async (ctx, ids) => [...Map.groupBy(await read(ctx, ids), (row) => row.of)].map(([id, rows]) => ({ id, rows })))
  return async (ctx: Context, id: number): Promise<Row[]> => (await find(ctx, id))?.rows ?? []
}

/** The columns of a table that a right needs. More does not hurt. */
export type Row<Table extends keyof DB, Columns extends keyof Selectable<DB[Table]>> = Pick<Selectable<DB[Table]>, Columns>

export const me = (ctx: Context): number => ctx.user?.id ?? 0

export const isPast = (moment: Date | null | undefined): boolean => moment != null && moment <= new Date()
export const isFuture = (moment: Date | null | undefined): boolean => moment != null && moment > new Date()
export const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000)

const courseColumns = [
  'id',
  'deleted_at',
  'is_published',
  'self_enrolment',
  'starts_at',
  'ends_at',
  'show_grades',
  'completion_enabled',
  'completion_criteria',
  'group_mode',
  'group_mode_forced',
] as const

export type CourseRow = Row<'courses', (typeof courseColumns)[number]>

export const hasStarted = (course: Pick<CourseRow, 'starts_at'>): boolean => !isFuture(course.starts_at)
/** After the end the course is read only: no new work or posts. */
export const hasEnded = (course: Pick<CourseRow, 'ends_at'>): boolean => isPast(course.ends_at)

/** Undefined for a deleted course. */
export const findCourse = finder('course', (ctx, ids) => ctx.db.selectFrom('courses').select(courseColumns).where('id', 'in', ids).where('deleted_at', 'is', null).execute())

const activityColumns = ['id', 'deleted_at', 'course_id', 'section_id', 'type', 'opens_at', 'due_at', 'closes_at', 'completion_rule', 'group_mode', 'grouping_id'] as const

export type ActivityRow = Row<'activities', (typeof activityColumns)[number]>

/** Undefined for a deleted activity. */
export const findActivity = finder('activity', (ctx, ids) =>
  ctx.db.selectFrom('activities').select(activityColumns).where('id', 'in', ids).where('deleted_at', 'is', null).execute(),
)

const enrolmentColumns = ['id', 'course_id', 'role', 'status', 'method_enabled', 'starts_at', 'ends_at', 'ended_at'] as const
export type EnrolmentRow = Row<'enrolments', (typeof enrolmentColumns)[number]>

/** Listed as a participant until ended_at is set; with access only while also active and between its dates. */
export const isCurrent = (enrolment: Omit<EnrolmentRow, 'id' | 'course_id' | 'role'>): boolean =>
  enrolment.ended_at === null && enrolment.status === 'active' && enrolment.method_enabled && !isFuture(enrolment.starts_at) && !isPast(enrolment.ends_at)

const listedEnrolments = listFinder('enrolments', (ctx, ids) =>
  ctx.db.selectFrom('enrolments').select(enrolmentColumns).select('user_id as of').where('user_id', 'in', ids).where('ended_at', 'is', null).execute(),
)

/** The enrolments that give a person access now. */
export const enrolmentsOf = async (ctx: Context, userId: number): Promise<EnrolmentRow[]> => (await listedEnrolments(ctx, userId)).filter(isCurrent)

export type GroupRow = Row<'groups', 'id' | 'course_id' | 'name' | 'messaging'>

/** Every group a person is in, also of courses they left. */
export const groupsOf = listFinder<GroupRow>('groups of', (ctx, ids) =>
  ctx.db
    .selectFrom('group_members')
    .innerJoin('groups', 'groups.id', 'group_members.group_id')
    .select(['groups.id', 'groups.course_id', 'groups.name', 'groups.messaging', 'group_members.user_id as of'])
    .where('group_members.user_id', 'in', ids)
    .orderBy('groups.name')
    .execute(),
)

export const isInGroup = async (ctx: Context, userId: number, groupId: number): Promise<boolean> => (await groupsOf(ctx, userId)).some((group) => group.id === groupId)

/** isCurrent() for a query on the table enrolments. */
export const currentEnrolments = (ctx: Context) => {
  const now = new Date()
  return ctx.db
    .selectFrom('enrolments')
    .where('enrolments.ended_at', 'is', null)
    .where('enrolments.status', '=', 'active')
    .where('enrolments.method_enabled', '=', true)
    .where((e) => e.or([e('enrolments.starts_at', 'is', null), e('enrolments.starts_at', '<=', now)]))
    .where((e) => e.or([e('enrolments.ends_at', 'is', null), e('enrolments.ends_at', '>', now)]))
}

/** The same questions for somebody else, such as whether a student may see what a notice is about. */
export const asPerson = (ctx: Context, user: NonNullable<Context['user']>): Context => ({ ...ctx, user, session: null, memo: new Map() })
