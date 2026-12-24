import { type PageSettings, pageSettings } from '../../../shared/resources.ts'
import { defineActivityType } from '../../core/activities.ts'
import { bodyImages } from '../../core/body-images.ts'
import type { Context, PersonContext } from '../../core/context.ts'

const defaults: PageSettings = { body: '', image: null, image_alt: '', show_title: true, show_description: true, show_modified: true }
const columns = ['body', 'show_title', 'show_description', 'show_modified'] as const

const read = (ctx: Context, activityId: number) => ctx.db.selectFrom('pages').select(columns).where('activity_id', '=', activityId).executeTakeFirst()

async function write(ctx: Context, activityId: number, page: Omit<PageSettings, 'image' | 'image_alt'>): Promise<void> {
  const row = { ...page, updated_at: new Date() }
  await ctx.db
    .insertInto('pages')
    .values({ ...row, activity_id: activityId, created_at: row.updated_at })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()
}

export const pageType = defineActivityType<PageSettings>({
  key: 'page',
  label: 'Page',
  description: 'Text and images to read on the site.',
  icon: 'document-text',
  category: 'resource',
  defaults,
  settings: pageSettings,
  load: async (ctx, { id }) => ({ ...defaults, ...(await read(ctx, id)) }),
  async save(ctx, { id }, { image, image_alt, ...page }) {
    // Only somebody who sent a picture has one to add, so this is a person.
    const body = image ? await bodyImages.append(ctx as PersonContext, ['activity', id], page.body, { upload: image, alt: image_alt, field: 'settings.image' }) : page.body
    await write(ctx, id, { ...page, body })
    await bodyImages.prune(ctx, ['activity', id], body)
  },
  async duplicate(ctx, from, to) {
    const page = await read(ctx, from.id)
    if (page) await write(ctx, to.id, { ...page, body: await bodyImages.copy(ctx, ['activity', from.id], ['activity', to.id], page.body) })
  },
  async leavesOut(ctx, { id }) {
    const page = await read(ctx, id)
    return page ? { title: !page.show_title, description: !page.show_description } : {}
  },
})
