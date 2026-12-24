import { defineModule } from '../../core/module.ts'
import { backupsRouter } from './router.ts'

export const backups = defineModule({
  name: 'backups',
  router: backupsRouter,
})
