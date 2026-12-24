import { defineModule } from '../../core/module.ts'
import { directoryRouter } from './router.ts'

export const directory = defineModule({
  name: 'directory',
  router: directoryRouter,
})
