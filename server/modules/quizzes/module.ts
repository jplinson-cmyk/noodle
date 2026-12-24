import { defineJob } from '../../core/jobs.ts'
import { defineModule } from '../../core/module.ts'
import { expireOverdue } from './attempts.ts'
import { http } from './http.ts'
import { ownData } from './own-data.ts'
import { quizzesRouter } from './router.ts'
import { quizType } from './type.ts'

export const quizzes = defineModule({
  name: 'quizzes',
  router: quizzesRouter,
  activityTypes: [quizType],
  http,
  jobs: [
    defineJob({
      name: 'submit-expired-quiz-attempts',
      every: '* * * * *',
      run: async (ctx) => void (await expireOverdue(ctx)),
    }),
  ],
  contentTables: {
    quizzes: ['activities', 'activity_id'],
    quiz_sections: ['activities', 'activity_id'],
    quiz_slots: ['activities', 'activity_id'],
    quiz_feedback_bands: ['activities', 'activity_id'],
  },
  peopleTables: { quiz_overrides: ['activities', 'activity_id'], quiz_attempts: ['activities', 'activity_id'], quiz_answers: ['quiz_attempts', 'quiz_attempt_id'] },
  ownData,
  on: {
    /** Its people go back to the times of the quiz. */
    async 'group.deleting'(ctx, { groupId }) {
      await ctx.db.deleteFrom('quiz_overrides').where('group_id', '=', groupId).execute()
    },
  },
})
