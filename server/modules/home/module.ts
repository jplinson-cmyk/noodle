import { defineModule } from '../../core/module.ts'
import { http } from './http.ts'
import { erase, ownData } from './own-data.ts'
import { homeRouter } from './router.ts'

export const home = defineModule({
  name: 'home',
  router: homeRouter,
  http,
  menus: {
    person: [
      { label: 'Calendar', url: '/calendar', order: 40 },
      { label: 'Private files', url: '/user/files', order: 50 },
    ],
  },
  blocks: [
    { key: 'calendar', label: 'Calendar' },
    { key: 'courses', label: 'Course overview' },
    { key: 'badges', label: 'Latest badges' },
    { key: 'files', label: 'Private files' },
    { key: 'recent', label: 'Recently accessed items' },
    { key: 'text', label: 'Text' },
    { key: 'timeline', label: 'Timeline' },
    { key: 'upcoming', label: 'Upcoming events' },
  ],
  contentTables: { calendar_events: ['courses', 'course_id'] },
  ownData,
  erase,
})
