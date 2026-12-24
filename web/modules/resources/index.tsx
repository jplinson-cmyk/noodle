import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [],
  activities: {
    page: { page: () => import('./page.tsx'), settings: () => import('./page-settings.tsx') },
    link: { page: () => import('./link.tsx'), settings: () => import('./link-settings.tsx') },
  },
})
