import { defineModule } from '../../core/module.ts'
import { coursesRouter } from './router.ts'

export const courses = defineModule({
  name: 'courses',
  router: coursesRouter,
})
