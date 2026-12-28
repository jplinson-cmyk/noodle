import { defineScreens } from '../../app/module.ts'

export default defineScreens({
  routes: [
    { path: '/activities/:activity/feedback/answer', page: () => import('./answer.tsx') },
    { path: '/activities/:activity/feedback/questions', page: () => import('./questions.tsx') },
    { path: '/activities/:activity/feedback/templates', page: () => import('./templates.tsx') },
    { path: '/activities/:activity/feedback/analysis', page: () => import('./analysis.tsx') },
    { path: '/activities/:activity/feedback/responses', page: () => import('./responses.tsx'), frame: 'wide' },
    { path: '/activities/:activity/feedback/responses/:number', page: () => import('./response.tsx') },
  ],
  activities: { feedback: { page: () => import('./home.tsx'), settings: () => import('./settings.tsx') } },
})
