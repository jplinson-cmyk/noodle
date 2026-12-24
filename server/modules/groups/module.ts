import { defineModule } from '../../core/module.ts'
import { groupsRouter } from './router.ts'

export const groups = defineModule({
  name: 'groups',
  router: groupsRouter,
})
