import { randomBytes } from 'node:crypto'
import { type Selectable, sql } from 'kysely'
import type { BadgeCriteria } from '../../shared/course.ts'
import type { DB } from '../db/types.ts'
import { type Context, inTransaction } from './context.ts'
import { notify } from './notify.ts'
import { isCurrent, oneOf } from './standing.ts'

/** The only writer of badge awards. Callers ask for the right first. */
export type Badge = Selectable<DB['badges']>

/** Nothing happens for people who already have it, or while the badge is not active. Without `by` the system gave it. */
export async function giveBadge(ctx: Context, badge: Badge, userIds: number[], by: number | null = null): Promise<void> {
  if (badge.status !== 'active' || userIds.length === 0) return
  await inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const awards = await ctx.db
      .insertInto('badge_awards')
      .values(
        userIds.map((user_id) => ({
          badge_id: badge.id,
          user_id,
          awarded_by: by,
          awarded_at: now,
          hash: randomBytes(20).toString('hex'),
          created_at: now,
          updated_at: now,
        })),
      )
      .onConflict((conflict) => conflict.columns(['badge_id', 'user_id']).doNothing())
      .returning(['user_id', 'hash'])
      .execute()
    const title = `You earned the badge "${badge.name}"`
    // shortcut: one notify() for each award, because each has its own address, until notify() takes an address per person.
    for (const award of awards) {
      await notify(ctx, award.user_id, {
        type: 'badge.awarded',
        title,
        url: `/badges/${award.hash}`,
        courseId: badge.course_id,
        mail: { subject: badge.message_subject || title, lines: [badge.message_body || title], button: 'See your badge' },
      })
    }
  })
}

/**
 * Gives course badges to everyone who has earned them. Runs every hour for the whole site, and at once for people who
 * finish something. Badges of the site are only given by hand.
 */
export async function reviewBadges(ctx: Context, only: { badgeId?: number; userIds?: number[]; courseId?: number } = {}): Promise<void> {
  let query = ctx.db
    .selectFrom('badges')
    .innerJoin('courses', 'courses.id', 'badges.course_id')
    .selectAll('badges')
    .where('badges.status', '=', 'active')
    .where('courses.deleted_at', 'is', null)
  if (only.badgeId !== undefined) query = query.where('badges.id', '=', only.badgeId)
  if (only.courseId !== undefined) query = query.where('badges.course_id', '=', only.courseId)
  const badges = await query.execute()

  for (const badge of badges) {
    const criteria = (badge.criteria ?? {}) as BadgeCriteria
    const activities = await ctx.db
      .selectFrom('activities')
      .select('id')
      .where('course_id', '=', badge.course_id ?? 0)
      .where('id', '=', oneOf(criteria.activities ?? []))
      .where('deleted_at', 'is', null)
      .execute()
    if (!criteria.course && activities.length === 0) continue // only a person can give this one

    const enough = (criteria.all ?? true) ? activities.length : 1
    let students = ctx.db
      .selectFrom('enrolments')
      .innerJoin('users', 'users.id', 'enrolments.user_id')
      .select('enrolments.user_id')
      .where('enrolments.course_id', '=', badge.course_id ?? 0)
      .where('enrolments.role', '=', 'student')
      .where(isCurrent())
      .where('users.suspended_at', 'is', null)
      .where(({ not, exists, selectFrom }) =>
        not(exists(selectFrom('badge_awards').select('id').where('badge_id', '=', badge.id).whereRef('badge_awards.user_id', '=', 'enrolments.user_id'))),
      )
      .where(
        sql<boolean>`((${criteria.course === true} and enrolments.completed_at is not null) or (${activities.length > 0} and ${enough} <= (
          select count(*) from activity_completions done
          where done.user_id = enrolments.user_id and done.activity_id = ${oneOf(activities.map((activity) => activity.id))})))`,
      )
    if (only.userIds) students = students.where('enrolments.user_id', '=', oneOf(only.userIds))
    await giveBadge(
      ctx,
      badge,
      (await students.execute()).map((row) => row.user_id),
    )
  }
}
