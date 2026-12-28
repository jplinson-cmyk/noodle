import { defineModule } from '../../core/module.ts'
import { course } from '../../rights/index.ts'
import { http } from './http.ts'
import { ltiRouter } from './router.ts'
import { ltiType } from './type.ts'

/** Nothing here belongs to a person: what a tool calls somebody is worked out each time, and the scores are in the gradebook. */
export const lti = defineModule({
  name: 'lti',
  router: ltiRouter,
  http,
  activityTypes: [ltiType],
  menus: {
    admin: [{ tab: 'Plugins', group: 'Activities', label: 'External tools', url: '/admin/lti-tools', order: 20 }],
    course: [{ label: 'External tools', url: '/courses/:course/lti-tools', order: 115, more: true, can: course.update }],
  },
  contentTables: {
    lti_tools: ['courses', 'course_id'],
    lti_activities: ['activities', 'activity_id'],
  },
})
