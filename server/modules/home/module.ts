import { defineModule } from '../../core/module.ts'
import { homeRouter } from './router.ts'

export const home = defineModule({
  name: 'home',
  router: homeRouter,
})
