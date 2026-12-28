import { defineScreens } from '../../app/module.ts'

const at = '/activities/:activity/glossary'

export default defineScreens({
  routes: [
    { path: `${at}/entries/create`, page: () => import('./entry-form.tsx') },
    { path: `${at}/entries/:entry`, page: () => import('./entry-page.tsx') },
    { path: `${at}/entries/:entry/edit`, page: () => import('./entry-form.tsx') },
    { path: `${at}/categories`, page: () => import('./categories.tsx') },
    { path: `${at}/import`, page: () => import('./import.tsx') },
    { path: `${at}/print`, page: () => import('./print.tsx'), frame: 'bare' },
  ],
  activities: {
    glossary: { page: () => import('./glossary.tsx'), settings: () => import('./glossary-settings.tsx') },
    wiki: { page: () => import('./wiki.tsx'), settings: () => import('./wiki-settings.tsx') },
  },
})
