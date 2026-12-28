import { asPerson, numberIn } from '../../core/http.ts'
import { defineModule } from '../../core/module.ts'
import { download, ownData, readable, sent } from './responses.ts'
import { feedbackRouter, staff } from './router.ts'
import { feedbackType } from './type.ts'

export const feedback = defineModule({
  name: 'feedback',
  router: feedbackRouter,
  activityTypes: [feedbackType],
  http(app) {
    app.get(
      '/activities/:id/feedback/export',
      asPerson(async (ctx, request, reply) => {
        const survey = await staff(ctx, numberIn(request))
        return download(ctx, survey, await readable(ctx, survey, true), reply)
      }),
    )
  },
  notices: [sent],
  contentTables: { feedbacks: ['activities', 'activity_id'], feedback_items: ['activities', 'activity_id'] },
  peopleTables: {
    feedback_responses: ['activities', 'activity_id'],
    feedback_answers: ['feedback_responses', 'feedback_response_id'],
    feedback_respondents: ['activities', 'activity_id'],
  },
  ownData,
})
