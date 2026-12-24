import { defineModule } from '../../core/module.ts'
import { peopleRouter } from './router.ts'

export const people = defineModule({
  name: 'people',
  router: peopleRouter,
})
