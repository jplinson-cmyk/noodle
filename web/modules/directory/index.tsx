import { defineScreens } from '../../app/module.ts'

// Every page of the site administration takes the whole width.
export default defineScreens({
  routes: [
    { path: '/admin/users', page: () => import('./users.tsx'), frame: 'wide' },
    { path: '/admin/users/create', page: () => import('./new-user.tsx'), frame: 'wide' },
    { path: '/admin/users/upload', page: () => import('./upload.tsx'), frame: 'wide' },
    { path: '/admin/users/:user', page: () => import('./user.tsx'), frame: 'wide' },
    { path: '/admin/cohorts', page: () => import('./cohorts.tsx'), frame: 'wide' },
    { path: '/admin/cohorts/:cohort', page: () => import('./cohort.tsx'), frame: 'wide' },
    { path: '/admin/profile-fields', page: () => import('./fields.tsx'), frame: 'wide' },
    { path: '/admin/administrators', page: () => import('./administrators.tsx'), frame: 'wide' },
    { path: '/admin/roles', page: () => import('./roles.tsx'), frame: 'wide' },
    { path: '/admin/policies', page: () => import('./policies.tsx'), frame: 'wide' },
    { path: '/admin/policies/create', page: () => import('./policy.tsx'), frame: 'wide' },
    { path: '/admin/policies/:policy', page: () => import('./policy.tsx'), frame: 'wide' },
    { path: '/admin/policies/:policy/agreements', page: () => import('./agreements.tsx'), frame: 'wide' },
    { path: '/admin/data-requests', page: () => import('./requests.tsx'), frame: 'wide' },
    { path: '/admin/courses', page: () => import('./courses.tsx'), frame: 'wide' },
    { path: '/admin/categories', page: () => import('./courses.tsx'), frame: 'wide' },
    { path: '/admin/categories/create', page: () => import('./category.tsx'), frame: 'wide' },
    { path: '/admin/categories/:category/edit', page: () => import('./category.tsx'), frame: 'wide' },
  ],
})
