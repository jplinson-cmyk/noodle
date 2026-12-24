import { defineModule } from '../../core/module.ts'
import { siteRouter } from './router.ts'

export const site = defineModule({
  name: 'site',
  router: siteRouter,
})
