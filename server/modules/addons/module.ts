import { defineModule } from '../../core/module.ts'
import { addonsRouter } from './router.ts'
import { screenFiles } from './screens.ts'
import { currentTheme } from './theme.ts'

export const addons = defineModule({
  name: 'addons',
  router: addonsRouter,
  http: screenFiles,
  menus: {
    admin: [
      { tab: 'Plugins', group: 'Add-ons', label: 'Add-ons', url: '/admin/addons', order: 5 },
      { tab: 'Appearance', group: 'Theme', label: 'Themes', url: '/admin/addons?kind=theme', order: 15 },
    ],
  },
  start: async (ctx) => ({ theme: await currentTheme(ctx) }),
})
