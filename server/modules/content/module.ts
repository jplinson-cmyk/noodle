import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { defineModule } from '../../core/module.ts'
import { course as rights } from '../../rights/index.ts'
import { contentRouter } from './router.ts'

/** Everybody starts again: nothing in the course is done, and nobody has finished it. Deleted activities can come back, so they count too. */
async function resetCompletion(ctx: Context, course: Course): Promise<void> {
  await ctx.db
    .deleteFrom('activity_completions')
    .where('activity_id', 'in', (query) => query.selectFrom('activities').select('id').where('course_id', '=', course.id))
    .execute()
  await ctx.db.updateTable('enrolments').set({ completed_at: null, self_completed_at: null, completed_activity_ids: null }).where('course_id', '=', course.id).execute()
}

export const content = defineModule({
  name: 'content',
  router: contentRouter,
  menus: { course: [{ label: 'Course', url: '/courses/:course', order: 10, can: rights.view }] },
  contentTables: { sections: ['courses', 'course_id'], activities: ['sections', 'section_id'] },
  peopleTables: { activity_completions: ['activities', 'activity_id'] },
  async ownData(ctx, userId) {
    const activities = await ctx.db
      .selectFrom('activity_completions')
      .innerJoin('activities', 'activities.id', 'activity_completions.activity_id')
      .innerJoin('courses', 'courses.id', 'activities.course_id')
      .select(['courses.title as course', 'activities.title as activity', 'activity_completions.completed_at'])
      .where('activity_completions.user_id', '=', userId)
      .orderBy('activity_completions.id')
      .execute()
    return { completed_activities: activities }
  },
  resets: [{ key: 'completion', label: 'Completion', run: resetCompletion }],
})
