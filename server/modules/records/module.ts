import { defineModule } from '../../core/module.ts'
import { recordsRouter } from './router.ts'

export const records = defineModule({
  name: 'records',
  router: recordsRouter,
})
