import { defineModule } from '../../core/module.ts'
import { knowledgeRouter } from './router.ts'

export const knowledge = defineModule({
  name: 'knowledge',
  router: knowledgeRouter,
})
