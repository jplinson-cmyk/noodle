import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/forum-trial/:activity', page: () => import('./trial.tsx') },
    { path: '/forum-trial/:activity/edit', page: () => import('./trial.tsx') },
    { path: '/discussions/:discussion', page: () => import('./discussion.tsx') },
    { path: '/discussions/:discussion/reply', page: () => import('./reply.tsx') },
    { path: '/activities/:activity/discussions/create', page: () => import('./create.tsx') },
    { path: '/activities/:activity/search', page: () => import('./search.tsx') },
    { path: '/activities/:activity/grade-people', page: () => import('./grade-people.tsx'), frame: 'wide' },
    { path: '/activities/:activity/subscribers', page: () => import('./subscribers.tsx') },
    { path: '/preferences/forum', page: () => import('./preferences.tsx') },
  ],
  activities: { forum: { page: () => import('./board.tsx'), settings: () => import('./settings.tsx') } },
})
