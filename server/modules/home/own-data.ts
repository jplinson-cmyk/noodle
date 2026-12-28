import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'
import { clearDashboard } from './layout.ts'
import { forgetFolders, privateFilesByPath } from './private-files.ts'
import { forgetVisits } from './visits.ts'

/** For "Your data". The private files themselves lie beside it: see accounts/export.ts. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const { db } = ctx
  const [events, imported, blocks, courses, recent, files] = await Promise.all([
    db
      .selectFrom('calendar_events')
      .leftJoin('courses', 'courses.id', 'calendar_events.course_id')
      .select(['type', 'courses.title as course', 'calendar_events.title', 'description', 'location', 'calendar_events.starts_at', 'calendar_events.ends_at'])
      .where('user_id', '=', userId)
      .where('subscription_id', 'is', null)
      .orderBy('calendar_events.starts_at')
      .orderBy('calendar_events.id')
      .execute(),
    db.selectFrom('calendar_subscriptions').select(['name', 'type', 'url', 'interval_minutes', 'last_synced_at']).where('user_id', '=', userId).orderBy('id').execute(),
    db
      .selectFrom('dashboard_blocks')
      .select(['type', 'region', 'config'])
      .where('user_id', '=', userId)
      .where('type', '!=', 'none')
      .orderBy('region')
      .orderBy('position')
      .execute(),
    db
      .selectFrom('course_user_flags')
      .innerJoin('courses', 'courses.id', 'course_user_flags.course_id')
      .select(['courses.title as course', 'starred', 'hidden', 'last_accessed_at'])
      .where('user_id', '=', userId)
      .orderBy('course_user_flags.id')
      .execute(),
    db
      .selectFrom('recent_items')
      .innerJoin('activities', 'activities.id', 'recent_items.activity_id')
      .select(['activities.title as activity', 'visited_at'])
      .where('user_id', '=', userId)
      .orderBy('visited_at')
      .execute(),
    privateFilesByPath(ctx, userId),
  ])
  return {
    calendar_events: events,
    imported_calendars: imported,
    dashboard: blocks,
    courses_on_dashboard: courses,
    recently_opened: recent,
    private_files: files.map(({ name, size }) => ({ name, size })),
  }
}

/** Course and site events they added stay. The files, the preferences and the key of the calendar go with the account itself. */
export async function erase(ctx: Context, userId: number): Promise<void> {
  await forgetFolders(ctx, userId)
  const imported = await ctx.db.selectFrom('calendar_subscriptions').select('id').where('user_id', '=', userId).execute()
  const ids = oneOf(imported.map((row) => row.id))
  await ctx.db
    .deleteFrom('calendar_events')
    .where((eb) => eb.or([eb('subscription_id', '=', ids), eb.and([eb('user_id', '=', userId), eb('type', '=', 'user')])]))
    .execute()
  await ctx.db.deleteFrom('calendar_subscriptions').where('id', '=', ids).execute()
  await clearDashboard(ctx, userId)
  await forgetVisits(ctx, userId)
}
