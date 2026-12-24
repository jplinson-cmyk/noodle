import { sql } from 'kysely'
import type { Context } from './context.ts'

/** The dates of an activity for one person, with overrides for them or their groups. extended_until is the extension of an assignment. */
export type OwnDates = { opens_at: Date | null; due_at: Date | null; closes_at: Date | null; extended_until: Date | null }
type Dated = { id: number; opens_at: Date | null; due_at: Date | null; closes_at: Date | null }
type Row = { activity_id: number; user_id: number } & Partial<OwnDates>

/** For all activities of these courses, or these activities, and these people in two queries. */
export async function ownDates(
  ctx: Context,
  where: { courseIds: number[] } | { activityIds: number[] },
  userIds: number[],
): Promise<(activity: Dated, userId: number) => OwnDates> {
  const inScope = 'courseIds' in where ? sql`activities.course_id = any(${where.courseIds}::bigint[])` : sql`activities.id = any(${where.activityIds}::bigint[])`

  const [overrides, extensions] = await Promise.all([
    // A person's own override wins. In several groups the kinder date counts.
    sql<Row>`
      select activity_id, user_id,
        coalesce(max(opens_at) filter (where own), min(opens_at)) as opens_at,
        coalesce(max(due_at) filter (where own), max(due_at)) as due_at,
        coalesce(max(closes_at) filter (where own), max(closes_at)) as closes_at
      from (
        select o.activity_id, coalesce(o.user_id, m.user_id) as user_id, o.user_id is not null as own, o.opens_at, o.due_at, o.closes_at
        from (
          select activity_id, user_id, group_id, opens_at, due_at, closes_at from assignment_overrides
          union all select activity_id, user_id, group_id, opens_at, due_at, closes_at from quiz_overrides
        ) o
        join activities on activities.id = o.activity_id
        left join group_members m on m.group_id = o.group_id
        where ${inScope}
      ) theirs
      where user_id = any(${userIds}::bigint[])
      group by activity_id, user_id`.execute(ctx.db),
    // It stands on the newest version of the work: the person's own, or that of the group they hand in with.
    sql<Row>`
      select s.activity_id, whose.user_id, s.extended_until
      from submissions s
      join activities on activities.id = s.activity_id
      join assignments on assignments.activity_id = s.activity_id
      left join group_members m on m.group_id = s.group_id
      cross join lateral (select case when s.group_id is null then s.user_id else m.user_id end as user_id) whose
      where s.extended_until is not null and ${inScope} and whose.user_id = any(${userIds}::bigint[])
        and not exists (
          select from submissions newer where newer.activity_id = s.activity_id and newer.number > s.number
            and case when s.group_id is null then newer.group_id is null and newer.user_id = s.user_id else newer.group_id = s.group_id end
        )
        and s.group_id is not distinct from case when assignments.team_submission then (
          select g.id from group_members gm join groups g on g.id = gm.group_id
          where gm.user_id = whose.user_id and g.course_id = activities.course_id and (activities.grouping_id is null
            or exists (select from grouping_groups gg where gg.grouping_id = activities.grouping_id and gg.group_id = g.id))
          order by lower(g.name), g.id limit 1
        ) end`.execute(ctx.db),
  ])

  const own = new Map<string, Partial<OwnDates>>()
  for (const row of [...overrides.rows, ...extensions.rows]) {
    const key = `${row.activity_id} ${row.user_id}`
    own.set(key, { ...own.get(key), ...row })
  }

  return (activity, userId) => {
    const mine = own.get(`${activity.id} ${userId}`)
    return {
      opens_at: mine?.opens_at ?? activity.opens_at,
      due_at: mine?.due_at ?? activity.due_at,
      closes_at: mine?.closes_at ?? activity.closes_at,
      extended_until: mine?.extended_until ?? null,
    }
  }
}
