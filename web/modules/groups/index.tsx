import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/courses/:course/groups', page: () => import('./groups.tsx'), frame: 'wide' },
    { path: '/courses/:course/groups/auto-create', page: () => import('./auto-create.tsx'), frame: 'wide' },
    { path: '/courses/:course/groups/overview', page: () => import('./overview.tsx'), frame: 'wide' },
    { path: '/courses/:course/groups/:group/members', page: () => import('./members.tsx'), frame: 'wide' },
    { path: '/courses/:course/groupings', page: () => import('./groupings.tsx'), frame: 'wide' },
  ],
})
