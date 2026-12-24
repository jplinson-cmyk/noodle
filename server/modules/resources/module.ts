import { defineModule } from '../../core/module.ts'
import { linkType } from './link.ts'
import { open } from './open.ts'
import { pageType } from './page.ts'
import { resourcesRouter } from './router.ts'

export const resources = defineModule({
  name: 'resources',
  router: resourcesRouter,
  http: open,
  activityTypes: [pageType, linkType],
  contentTables: { pages: ['activities', 'activity_id'], links: ['activities', 'activity_id'] },
})
