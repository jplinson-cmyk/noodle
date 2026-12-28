import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/admin/users', page: () => import('./users.tsx'), frame: 'wide' },
    { path: '/admin/users/create', page: () => import('./new-user.tsx') },
    { path: '/admin/users/upload', page: () => import('./upload.tsx') },
    { path: '/admin/users/:user', page: () => import('./user.tsx') },
    { path: '/admin/cohorts', page: () => import('./cohorts.tsx') },
    { path: '/admin/cohorts/:cohort', page: () => import('./cohort.tsx'), frame: 'wide' },
    { path: '/admin/profile-fields', page: () => import('./fields.tsx') },
    { path: '/admin/administrators', page: () => import('./administrators.tsx') },
    { path: '/admin/roles', page: () => import('./roles.tsx') },
    { path: '/admin/policies', page: () => import('./policies.tsx') },
    { path: '/admin/policies/create', page: () => import('./policy.tsx') },
    { path: '/admin/policies/:policy', page: () => import('./policy.tsx') },
    { path: '/admin/policies/:policy/agreements', page: () => import('./agreements.tsx') },
    { path: '/admin/data-requests', page: () => import('./requests.tsx'), frame: 'wide' },
    { path: '/admin/courses', page: () => import('./courses.tsx'), frame: 'wide' },
    { path: '/admin/categories', page: () => import('./courses.tsx'), frame: 'wide' },
    { path: '/admin/categories/create', page: () => import('./category.tsx') },
    { path: '/admin/categories/:category/edit', page: () => import('./category.tsx') },
  ],
})
