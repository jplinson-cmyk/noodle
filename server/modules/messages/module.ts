import { defineModule } from '../../core/module.ts'
import { messagesRouter } from './router.ts'

export const messages = defineModule({
  name: 'messages',
  router: messagesRouter,
})
