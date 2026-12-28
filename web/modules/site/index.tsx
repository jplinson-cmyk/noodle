import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/admin', page: () => import('./hub.tsx'), frame: 'wide' },
    { path: '/admin/settings/:page', page: () => import('./settings.tsx'), frame: 'wide' },
    { path: '/admin/activity-types', page: () => import('./activity-types.tsx'), frame: 'wide' },
    { path: '/admin/audit', page: () => import('./logs.tsx'), frame: 'wide' },
    { path: '/admin/setting-changes', page: () => import('./changes.tsx'), frame: 'wide' },
    { path: '/admin/security-checks', page: () => import('./checks.tsx'), frame: 'wide' },
    { path: '/admin/mail', page: () => import('./mail.tsx'), frame: 'wide' },
    { path: '/admin/tasks', page: () => import('./tasks.tsx'), frame: 'wide' },
  ],
})
