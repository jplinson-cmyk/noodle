import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/grades', page: () => import('./overview.tsx') },
    { path: '/courses/:course/my-grades', page: () => import('./mine.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades', page: () => import('./table.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/history', page: () => import('./history.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/summary', page: () => import('./summary.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/single', page: () => import('./single.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/user', page: () => import('./user.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/setup', page: () => import('./setup.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/import', page: () => import('./import.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/export-options', page: () => import('./export.tsx'), frame: 'wide' },
    { path: '/courses/:course/grades/outcomes', page: () => import('./outcomes.tsx') },
    { path: '/courses/:course/grades/letters', page: () => import('./letters.tsx') },
    { path: '/courses/:course/grades/scales', page: () => import('./scales.tsx') },
    { path: '/admin/grade-letters', page: () => import('./letters.tsx'), frame: 'wide' },
    { path: '/admin/scales', page: () => import('./scales.tsx'), frame: 'wide' },
  ],
})
