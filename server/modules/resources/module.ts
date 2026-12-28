import { defineModule } from '../../core/module.ts'
import { bookType } from './book.ts'
import { choiceType, ownChoices } from './choice.ts'
import { fileType } from './file.ts'
import { folderType } from './folder.ts'
import { http } from './http.ts'
import { labelType } from './label.ts'
import { linkType } from './link.ts'
import { pageType } from './page.ts'
import { resourcesRouter } from './router.ts'

const ofActivity: ['activities', string] = ['activities', 'activity_id']

export const resources = defineModule({
  name: 'resources',
  router: resourcesRouter,
  http,
  activityTypes: [pageType, linkType, fileType, folderType, bookType, labelType, choiceType],
  contentTables: {
    pages: ofActivity,
    links: ofActivity,
    file_resources: ofActivity,
    folders: ofActivity,
    books: ofActivity,
    book_chapters: ofActivity,
    choices: ofActivity,
    choice_options: ofActivity,
  },
  peopleTables: { choice_answers: ofActivity },
  ownData: async (ctx, userId) => ({ choices: await ownChoices(ctx, userId) }),
})
