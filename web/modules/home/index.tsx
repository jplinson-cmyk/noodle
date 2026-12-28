import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/', page: () => import('./front.tsx'), who: 'everyone' },
    { path: '/dashboard', page: () => import('./dashboard.tsx') },
    { path: '/my/courses', page: () => import('./my-courses.tsx') },
    { path: '/calendar', page: () => import('./calendar.tsx') },
    { path: '/calendar/export', page: () => import('./export.tsx') },
    { path: '/calendar/imported', page: () => import('./imports.tsx') },
    { path: '/user/files', page: () => import('./private-files.tsx') },
  ],
  blocks: {
    calendar: () => import('./blocks/calendar.tsx'),
    courses: () => import('./course-overview.tsx'),
    badges: () => import('./blocks/badges.tsx'),
    files: () => import('./blocks/files.tsx'),
    recent: () => import('./blocks/recent.tsx'),
    text: () => import('./blocks/text.tsx'),
    timeline: () => import('./blocks/timeline.tsx'),
    upcoming: () => import('./blocks/upcoming.tsx'),
  },
})
