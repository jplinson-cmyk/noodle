import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/login', page: () => import('./log-in.tsx'), frame: 'login', who: 'guest' },
    { path: '/two-factor-challenge', page: () => import('./code.tsx'), frame: 'login', who: 'guest' },
    { path: '/register', page: () => import('./sign-up.tsx'), frame: 'login', who: 'guest' },
    { path: '/forgot-password', page: () => import('./forgot-password.tsx'), frame: 'login', who: 'guest' },
    { path: '/reset-password/:token', page: () => import('./reset-password.tsx'), frame: 'login', who: 'guest' },
    { path: '/invitations/:user/:key', page: () => import('./invitation.tsx'), frame: 'login', who: 'everyone' },
    { path: '/email/verify', page: () => import('./check-email.tsx'), frame: 'login' },
    { path: '/email/verify/:id/:hash', page: () => import('./verify-email.tsx'), frame: 'login' },
    { path: '/policies', page: () => import('./policies.tsx'), frame: 'login', who: 'everyone' },
    { path: '/policies/:id', page: () => import('./policy.tsx'), frame: 'login', who: 'everyone' },
    { path: '/policies/agree', page: () => import('./agree.tsx') },
    { path: '/account/password', page: () => import('./choose-password.tsx') },
    { path: '/account/two-step', page: () => import('./two-step.tsx') },
    { path: '/account/details', page: () => import('./details.tsx') },
    { path: '/account/data', page: () => import('./your-data.tsx') },
    { path: '/settings', page: () => import('./profile.tsx') },
    { path: '/settings/profile', page: () => import('./profile.tsx') },
    { path: '/settings/security', page: () => import('./security.tsx') },
    { path: '/settings/appearance', page: () => import('./appearance.tsx') },
    { path: '/user/preferences', page: () => import('./preferences.tsx') },
    { path: '/user/preferences/calendar', page: () => import('./calendar-preferences.tsx') },
    { path: '/user/sessions', page: () => import('./browsers.tsx') },
  ],
})
