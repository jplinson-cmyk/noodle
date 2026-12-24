import { defineModule } from '../../core/module.ts'
import { feedbackRouter } from './router.ts'

export const feedback = defineModule({
  name: 'feedback',
  router: feedbackRouter,
})
