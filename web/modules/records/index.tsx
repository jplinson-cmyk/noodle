import { defineScreens } from '../../app/module.ts'

const at = '/activities/:activity/database'

export default defineScreens({
  routes: [
    { path: `${at}/fields`, page: () => import('./fields.tsx') },
    { path: `${at}/templates`, page: () => import('./templates.tsx') },
    { path: `${at}/presets`, page: () => import('./presets.tsx') },
    { path: `${at}/entries`, page: () => import('./single.tsx') },
    { path: `${at}/entries/create`, page: () => import('./entry-form.tsx') },
    { path: `${at}/entries/import`, page: () => import('./import.tsx') },
    { path: `${at}/entries/:entry`, page: () => import('./single.tsx') },
    { path: `${at}/entries/:entry/edit`, page: () => import('./entry-form.tsx') },
  ],
  activities: { database: { page: () => import('./list.tsx'), settings: () => import('./settings.tsx') } },
})
