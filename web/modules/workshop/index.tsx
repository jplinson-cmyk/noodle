import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/activities/:activity/workshop/submit', page: () => import('./submit.tsx') },
    { path: '/activities/:activity/workshop/examples/:example', page: () => import('./submit.tsx') },
    { path: '/activities/:activity/workshop/submissions/:submission', page: () => import('./submission.tsx') },
    { path: '/activities/:activity/workshop/submissions/:submission/assess', page: () => import('./assess.tsx') },
    { path: '/activities/:activity/workshop/allocations', page: () => import('./allocations.tsx') },
    { path: '/activities/:activity/workshop/form', page: () => import('./form.tsx') },
  ],
  activities: { workshop: { page: () => import('./home.tsx'), settings: () => import('./settings.tsx') } },
})
