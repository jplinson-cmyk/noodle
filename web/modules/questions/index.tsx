import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/courses/:course/questions', page: () => import('./bank.tsx'), frame: 'wide' },
    { path: '/courses/:course/questions/categories', page: () => import('./categories.tsx') },
    { path: '/courses/:course/questions/import', page: () => import('./import.tsx') },
    { path: '/courses/:course/questions/export', page: () => import('./export.tsx') },
    { path: '/courses/:course/questions/create', page: () => import('./editor.tsx') },
    { path: '/courses/:course/questions/:question/edit', page: () => import('./editor.tsx') },
    { path: '/courses/:course/questions/:question/preview', page: () => import('./preview.tsx') },
    { path: '/activities/:activity/questions', page: () => import('./contents.tsx') },
    { path: '/activities/:activity/attempts', page: () => import('./attempts.tsx') },
    { path: '/attempts/:attempt/mark', page: () => import('./mark.tsx') },
  ],
})
