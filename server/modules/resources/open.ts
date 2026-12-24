import type { FastifyInstance } from 'fastify'
import { findActivity } from '../../core/activities.ts'
import { viewed } from '../../core/completion.ts'
import { asPerson, numberIn } from '../../core/http.ts'
import { allow, activity as rights } from '../../rights/index.ts'
import { linkOf } from './link.ts'

/**
 * The course page opens a link at once, so this address takes the place of the activity's page: it asks for the right, counts as viewing and
 * leads on. Anything else goes to its own page. The builder of the other resources adds files here.
 */
export function open(app: FastifyInstance): void {
  app.get(
    '/activities/:id/open',
    asPerson(async (ctx, request, reply) => {
      const activity = await findActivity(ctx, numberIn(request))
      allow(await rights.view(ctx, activity))
      const link = activity.type === 'link' ? await linkOf(ctx, activity.id) : null
      if (!link || link.display === 'embed') return reply.redirect(`/activities/${activity.id}`)
      await viewed(ctx, activity)
      // A header takes no letters like é. This writes them the way an address does.
      return reply.redirect(new URL(link.url).href)
    }),
  )
}
