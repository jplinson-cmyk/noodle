import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/courses/:course', page: () => import('./course.tsx') },
    { path: '/courses/:course/sections/:section/activities/create/:type', page: () => import('./new-activity.tsx') },
    { path: '/activities/:activity', page: () => import('./activity.tsx') },
    { path: '/activities/:activity/edit', page: () => import('./edit-activity.tsx') },
  ],
  places: { courseIndex: () => import('./course-index.tsx') },
})
