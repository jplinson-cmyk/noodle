import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/admin/backups', page: () => import('./backups.tsx'), frame: 'wide' },
    { path: '/admin/restore', page: () => import('./restore.tsx') },
    { path: '/courses/:course/backups', page: () => import('./course-backups.tsx') },
  ],
})
