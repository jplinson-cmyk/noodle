import { z } from 'zod'
import { embedUrl } from '../../../shared/resources.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { missing } from '../../core/errors.ts'
import { person, router } from '../../core/trpc.ts'
import { allow, activity as rights } from '../../rights/index.ts'
import { linkOf } from './link.ts'

const inActivity = z.object({ activityId: z.number().int().min(0) })

/** An activity of this type that the person may read. */
async function readable(ctx: PersonContext, activityId: number, type: string): Promise<Activity> {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== type) missing()
  allow(await rights.view(ctx, activity))
  return activity
}

export const resourcesRouter = router({
  page: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id } = await readable(ctx, input.activityId, 'page')
    const page = await ctx.db.selectFrom('pages').select(['body', 'show_modified', 'updated_at']).where('activity_id', '=', id).executeTakeFirst()
    return { body: page?.body ?? '', modifiedAt: page?.show_modified ? page.updated_at : null }
  }),

  /** Null when the address is not there, such as after a restore that lost it. */
  link: person.input(inActivity).query(async ({ ctx, input }) => {
    const { id } = await readable(ctx, input.activityId, 'link')
    const link = await linkOf(ctx, id)
    return { link: link && { url: link.url, display: link.display, embedUrl: embedUrl(link.url) } }
  }),
})
