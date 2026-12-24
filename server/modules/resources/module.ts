import { defineModule } from '../../core/module.ts'
import { resourcesRouter } from './router.ts'

export const resources = defineModule({
  name: 'resources',
  router: resourcesRouter,
})
