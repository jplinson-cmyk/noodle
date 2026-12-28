import { activityTypeOf } from '../../core/activities.ts'
import { closedIds, visibleTo } from '../../core/availability.ts'
import type { PersonContext } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'

/** What the small blocks of the Dashboard show. Every one reads only the person's own things. */

/** What somebody opened last. What they may no longer see is left out. */
export async function recentItems(ctx: PersonContext) {
  const closed = await closedIds(ctx, ctx.user.id)
  const rows = await ctx.db
    .selectFrom('recent_items')
    .innerJoin('activities', 'activities.id', 'recent_items.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .select(['activities.id', 'activities.title', 'activities.type', 'courses.title as course'])
    .where('recent_items.user_id', '=', ctx.user.id)
    .where(await visibleTo(ctx, ctx.user))
    .where((eb) => eb.not(eb('activities.id', '=', oneOf(closed))))
    .orderBy('recent_items.visited_at', 'desc')
    .orderBy('recent_items.id', 'desc')
    .limit(9)
    .execute()
  return rows.map(({ type, ...row }) => {
    const { icon, category } = activityTypeOf({ type })
    return { ...row, icon, category }
  })
}

export async function latestBadges(ctx: PersonContext) {
  const rows = await ctx.db
    .selectFrom('badge_awards')
    .innerJoin('badges', 'badges.id', 'badge_awards.badge_id')
    .select(['badge_awards.hash', 'badges.id', 'badges.name'])
    .where('badge_awards.user_id', '=', ctx.user.id)
    .orderBy('badge_awards.awarded_at', 'desc')
    .orderBy('badge_awards.id', 'desc')
    .limit(10)
    .execute()
  const images = await files.of(
    ctx,
    'badge',
    rows.map((row) => row.id),
    'badge',
  )
  return rows.map(({ id, hash, name }) => {
    const image = images.find((file) => file.attachable_id === id)
    return { hash, name, image: image ? files.url(image) : null }
  })
}

export async function latestFiles(ctx: PersonContext) {
  const own = await files.of(ctx, 'user', ctx.user.id, 'private')
  return own.toReversed().slice(0, 10).map(files.view)
}
