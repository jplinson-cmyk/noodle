import { defineModule } from '../../core/module.ts'
import { gradebookRouter } from './router.ts'

export const gradebook = defineModule({
  name: 'gradebook',
  router: gradebookRouter,
})
