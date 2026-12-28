import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/attempts/:attempt', page: () => import('./attempt.tsx') },
    { path: '/attempts/:attempt/summary', page: () => import('./summary.tsx') },
    { path: '/attempts/:attempt/review', page: () => import('./review.tsx') },
    { path: '/activities/:activity/preview', page: () => import('./preview.tsx') },
    { path: '/activities/:activity/reports', page: () => import('./grades.tsx'), frame: 'wide' },
    { path: '/activities/:activity/reports/responses', page: () => import('./responses.tsx'), frame: 'wide' },
    { path: '/activities/:activity/reports/statistics', page: () => import('./statistics.tsx'), frame: 'wide' },
    { path: '/activities/:activity/reports/manual-grading', page: () => import('./manual-grading.tsx'), frame: 'wide' },
    { path: '/activities/:activity/overrides', page: () => import('./overrides.tsx'), frame: 'wide' },
  ],
  activities: { quiz: { page: () => import('./home.tsx'), settings: () => import('./settings.tsx') } },
})
