import { defineModule } from '../../core/module.ts'
import { addonsRouter } from './router.ts'

export const addons = defineModule({
  name: 'addons',
  router: addonsRouter,
})
