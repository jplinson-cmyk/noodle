import { defineModule } from '../../core/module.ts'
import { contentRouter } from './router.ts'

export const content = defineModule({
  name: 'content',
  router: contentRouter,
})
