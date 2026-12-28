import { defineScreens } from '../../app/module.ts'

const chapterForm = () => import('./chapter-form.tsx')

export default defineScreens({
  routes: [
    { path: '/activities/:activity/files', page: () => import('./folder-files.tsx') },
    { path: '/activities/:activity/chapters/create', page: chapterForm },
    { path: '/activities/:activity/chapters/:chapter/edit', page: chapterForm },
    { path: '/activities/:activity/print', page: () => import('./print-book.tsx'), frame: 'bare' },
    { path: '/activities/:activity/choice-responses', page: () => import('./responses.tsx') },
  ],
  activities: {
    page: { page: () => import('./page.tsx'), settings: () => import('./page-settings.tsx') },
    link: { page: () => import('./link.tsx'), settings: () => import('./link-settings.tsx') },
    file: { page: () => import('./file.tsx'), settings: () => import('./file-settings.tsx'), inline: () => import('./file-inline.tsx') },
    folder: { page: () => import('./folder.tsx'), settings: () => import('./folder-settings.tsx'), inline: () => import('./folder-inline.tsx') },
    book: { page: () => import('./book.tsx'), settings: () => import('./book-settings.tsx') },
    label: { page: () => import('./label.tsx'), settings: () => import('./label-settings.tsx'), inline: () => import('./label-inline.tsx') },
    choice: { page: () => import('./choice.tsx'), settings: () => import('./choice-settings.tsx') },
  },
})
