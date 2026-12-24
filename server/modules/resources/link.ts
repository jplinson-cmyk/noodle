import { isWebAddress, type LinkSettings, linkSettings } from '../../../shared/resources.ts'
import { defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'

const defaults: LinkSettings = { url: '', display: 'auto' }

/** Null when there is no address that people can go to. One from a backup never went through the form, so it is looked at again. */
export async function linkOf(ctx: Context, activityId: number): Promise<LinkSettings | null> {
  const link = (await ctx.db.selectFrom('links').select(['url', 'display']).where('activity_id', '=', activityId).executeTakeFirst()) as LinkSettings | undefined
  return link && isWebAddress(link.url) ? link : null
}

export const linkType = defineActivityType<LinkSettings>({
  key: 'link',
  label: 'URL',
  description: 'The address of another website, opened from the course page or shown inside it.',
  icon: 'link',
  category: 'resource',
  defaults,
  settings: linkSettings,
  load: async (ctx, { id }) => (await linkOf(ctx, id)) ?? defaults,
  async save(ctx, { id }, link) {
    const row = { ...link, updated_at: new Date() }
    await ctx.db
      .insertInto('links')
      .values({ ...row, activity_id: id, created_at: row.updated_at })
      .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
      .execute()
  },
  async opensDirectly(ctx, ids) {
    const rows = await ctx.db.selectFrom('links').select(['activity_id', 'display']).where('activity_id', 'in', ids).where('display', '!=', 'embed').execute()
    return new Map(rows.map((row) => [row.activity_id, { newTab: row.display !== 'open' }]))
  },
})
