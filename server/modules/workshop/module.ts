import { defineModule } from '../../core/module.ts'
import { phasesJob } from './phases.ts'
import { workshopRouter } from './router.ts'
import { workshopType } from './type.ts'

export const workshop = defineModule({
  name: 'workshop',
  router: workshopRouter,
  activityTypes: [workshopType],
  jobs: [phasesJob],

  contentTables: {
    workshops: ['activities', 'activity_id'],
    workshop_criteria: ['activities', 'activity_id'],
    workshop_levels: ['workshop_criteria', 'workshop_criterion_id'],
  },
  peopleTables: {
    workshop_submissions: ['activities', 'activity_id'],
    workshop_assessments: ['workshop_submissions', 'workshop_submission_id'],
    workshop_scores: ['workshop_assessments', 'workshop_assessment_id'],
  },

  ownData: async (ctx, userId) => ({
    workshop_submissions: await ctx.db
      .selectFrom('workshop_submissions')
      .innerJoin('activities', 'activities.id', 'workshop_submissions.activity_id')
      .select(['activities.title as workshop', 'workshop_submissions.title', 'submitted_at', 'body as text'])
      .where('user_id', '=', userId)
      .orderBy('workshop_submissions.id')
      .execute(),
    workshop_assessments_written: await ctx.db
      .selectFrom('workshop_assessments')
      .select(['assessed_at', 'feedback'])
      .where('user_id', '=', userId)
      .where('assessed_at', 'is not', null)
      .orderBy('id')
      .execute(),
  }),
})
