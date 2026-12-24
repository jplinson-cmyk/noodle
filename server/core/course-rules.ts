import { z } from 'zod'
import { defineActivityType } from './activities.ts'
import { reviewBadges } from './badges.ts'
import { evaluateAll, evaluateDates } from './completion.ts'
import { defineJob } from './jobs.ts'
import { defineModule } from './module.ts'
import { copyInside } from './outline.ts'

/** A section inside a section. The activity row holds its place; its contents sit in the section that has its id as parent_activity_id. */
const subsection = defineActivityType({
  key: 'subsection',
  label: 'Subsection',
  description: 'A titled group inside a section, to keep long sections tidy.',
  icon: 'rectangle-group',
  category: 'other',
  usesGroups: false,
  completionRules: ['none'],
  showsInline: true,
  defaults: {},
  settings: z.object({}),
  load: async () => ({}),
  async save(ctx, activity) {
    await ctx.db
      .insertInto('sections')
      .values({ course_id: activity.course_id, parent_activity_id: activity.id, title: '', position: 0, created_at: new Date(), updated_at: new Date() })
      .onConflict((conflict) => conflict.column('parent_activity_id').doNothing())
      .execute()
  },
  async duplicate(ctx, from, to) {
    await subsection.save(ctx, to, {})
    const inside = (id: number) => ctx.db.selectFrom('sections').selectAll().where('parent_activity_id', '=', id).executeTakeFirst()
    const [source, copy] = [await inside(from.id), await inside(to.id)]
    if (source && copy) await copyInside(ctx, source.id, copy)
  },
})

/** What the rules of a course bring to the program. */
export const courseRules = defineModule({
  name: 'course-rules',
  activityTypes: [subsection],
  notices: [{ key: 'badge.awarded', group: 'System', label: 'New badges' }],
  jobs: [
    defineJob({ name: 'courses.check-completion', data: z.object({ courseId: z.number() }), run: (ctx, { courseId }) => evaluateAll(ctx, courseId) }),
    defineJob({ name: 'course-completion-dates', every: '0 * * * *', run: evaluateDates }),
    defineJob({ name: 'badges-review', every: '0 * * * *', run: (ctx) => reviewBadges(ctx) }),
  ],
})
