import { defineScreens } from '../../app/module.ts'

const messenger = () => import('./messenger.tsx')

export default defineScreens({
  routes: [
    { path: '/messages', page: messenger },
    { path: '/messages/with/:user', page: () => import('./write-to.tsx') },
    { path: '/messages/:conversation', page: messenger },
    { path: '/preferences/messaging', page: () => import('./message-preferences.tsx') },
    { path: '/notifications', page: () => import('./notification-centre.tsx') },
    { path: '/preferences/notifications', page: () => import('./notification-preferences.tsx') },
  ],
  places: { bell: () => import('./bell.tsx'), messages: () => import('./icon.tsx') },
})
