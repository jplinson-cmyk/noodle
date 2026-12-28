import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/courses', page: () => import('./catalogue.tsx') },
    { path: '/courses/create', page: () => import('./create.tsx') },
    { path: '/courses/:course/settings', page: () => import('./settings.tsx') },
    { path: '/courses/:course/join', page: () => import('./join.tsx') },
    { path: '/courses/:course/completion', page: () => import('./completion.tsx') },
    { path: '/courses/:course/completion/mine', page: () => import('./my-completion.tsx') },
    { path: '/courses/:course/reports/completion', page: () => import('./completion-report.tsx') },
    { path: '/courses/:course/import', page: () => import('./import.tsx') },
    { path: '/courses/:course/copy', page: () => import('./copy.tsx') },
    { path: '/courses/:course/reset', page: () => import('./reset.tsx') },
  ],
})
