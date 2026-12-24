import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/dev-assignments/:activity/:what?', page: () => import('./preview.tsx') },
    { path: '/activities/:activity/submissions', page: () => import('./submissions.tsx'), frame: 'wide' },
    // The grader fills the window: no top bar, no drawers.
    { path: '/activities/:activity/grader/:participant', page: () => import('./grader.tsx'), frame: 'bare' },
    { path: '/submissions/:submission', page: () => import('./grader.tsx'), frame: 'bare' },
    { path: '/activities/:activity/grading-form', page: () => import('./grading-form.tsx'), frame: 'wide' },
    { path: '/activities/:activity/assignment-overrides', page: () => import('./overrides.tsx'), frame: 'wide' },
  ],
  activities: { assignment: { page: () => import('./home.tsx'), settings: () => import('./settings.tsx') } },
})
