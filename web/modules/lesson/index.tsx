import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/activities/:activity/lesson/play', page: () => import('./play.tsx') },
    { path: '/activities/:activity/lesson/pages', page: () => import('./edit-pages.tsx') },
    { path: '/activities/:activity/lesson/pages/create', page: () => import('./page-form.tsx') },
    { path: '/activities/:activity/lesson/pages/:page/edit', page: () => import('./page-form.tsx') },
    { path: '/activities/:activity/lesson/reports', page: () => import('./reports.tsx'), frame: 'wide' },
    { path: '/activities/:activity/lesson/attempts/:attempt', page: () => import('./attempt.tsx') },
    { path: '/activities/:activity/lesson/essays', page: () => import('./essays.tsx') },
  ],
  activities: { lesson: { page: () => import('./home.tsx'), settings: () => import('./settings.tsx') } },
})
