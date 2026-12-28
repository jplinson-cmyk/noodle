import { defineScreens } from '../../app/module.ts'

const tools = () => import('./tools.tsx')

export default defineScreens({
  routes: [
    { path: '/admin/lti-tools', page: tools },
    { path: '/courses/:course/lti-tools', page: tools },
  ],
  activities: { lti: { page: () => import('./view.tsx'), settings: () => import('./settings.tsx') } },
})
