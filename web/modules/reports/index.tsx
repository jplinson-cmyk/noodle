import { defineScreens } from '../../app/module.ts'

const reports = '/courses/:course/reports'

export default defineScreens({
  routes: [
    { path: reports, page: () => import('./list.tsx') },
    { path: `${reports}/logs`, page: () => import('./logs.tsx'), frame: 'wide' },
    { path: `${reports}/live-logs`, page: () => import('./live-logs.tsx'), frame: 'wide' },
    { path: `${reports}/activity`, page: () => import('./views.tsx'), frame: 'wide' },
    { path: `${reports}/participation`, page: () => import('./participation.tsx'), frame: 'wide' },
    { path: `${reports}/activity-completion`, page: () => import('./completion.tsx'), frame: 'wide' },
    { path: '/badges/mine', page: () => import('./my-badges.tsx') },
    { path: '/badges/:hash', page: () => import('./award.tsx') },
    { path: '/badges/:badge/edit', page: () => import('./edit-badge.tsx') },
    { path: '/courses/:course/badges', page: () => import('./badges.tsx') },
    { path: '/courses/:course/badges/create', page: () => import('./new-badge.tsx') },
    { path: '/admin/badges', page: () => import('./badges.tsx') },
    { path: '/admin/badges/create', page: () => import('./new-badge.tsx') },
  ],
})
