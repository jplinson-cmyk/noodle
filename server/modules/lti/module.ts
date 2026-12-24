import { defineModule } from '../../core/module.ts'
import { ltiRouter } from './router.ts'

export const lti = defineModule({
  name: 'lti',
  router: ltiRouter,
})
