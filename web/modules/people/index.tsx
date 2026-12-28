import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/courses/:course/participants', page: () => import('./participants.tsx'), frame: 'wide' },
    { path: '/courses/:course/enrolment-methods', page: () => import('./methods.tsx') },
    { path: '/courses/:course/switch-role', page: () => import('./switch-role.tsx') },
    { path: '/user', page: () => import('./profile.tsx') },
    { path: '/user/reports', page: () => import('./reports.tsx') },
    { path: '/user/:user', page: () => import('./profile.tsx') },
    { path: '/user/:user/posts', page: () => import('./posts.tsx') },
    { path: '/user/:user/edit', page: () => import('./edit.tsx') },
  ],
  places: {
    courseNotice: () => import('./role-strip.tsx'),
    courseRole: () => import('./role-menu.tsx'),
  },
})
