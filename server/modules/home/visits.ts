import type { Context, PersonContext } from '../../core/context.ts'

/** When somebody last opened a course and an activity: for "Sort by last accessed" and for "Recently accessed items". */

export async function courseVisited(ctx: PersonContext, courseId: number): Promise<void> {
  const now = new Date()
  await ctx.db
    .insertInto('course_user_flags')
    .values({ user_id: ctx.user.id, course_id: courseId, last_accessed_at: now })
    .onConflict((row) => row.columns(['user_id', 'course_id']).doUpdateSet({ last_accessed_at: now, updated_at: now }))
    .execute()
}

export async function activityVisited(ctx: PersonContext, activity: { id: number; course_id: number }): Promise<void> {
  const now = new Date()
  await courseVisited(ctx, activity.course_id)
  await ctx.db
    .insertInto('recent_items')
    .values({ user_id: ctx.user.id, activity_id: activity.id, visited_at: now })
    .onConflict((row) => row.columns(['user_id', 'activity_id']).doUpdateSet({ visited_at: now }))
    .execute()
}

export async function forgetVisits(ctx: Context, userId: number): Promise<void> {
  await ctx.db.deleteFrom('course_user_flags').where('user_id', '=', userId).execute()
  await ctx.db.deleteFrom('recent_items').where('user_id', '=', userId).execute()
}
