import { defineModule } from '../../core/module.ts'
import { reportsRouter } from './router.ts'

export const reports = defineModule({
  name: 'reports',
  router: reportsRouter,
})
