import { defineScreens } from '../../../../web/app/module.ts'

const overview = '/addons/checklist/activities/:activity/overview'

export default defineScreens({
  routes: [
    { path: overview, page: () => import('./overview.tsx') },
    { path: `${overview}/:user`, page: () => import('./student.tsx') },
  ],
  activities: { checklist: { page: () => import('./view.tsx'), settings: () => import('./settings.tsx') } },
})
