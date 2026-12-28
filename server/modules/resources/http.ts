import type { FastifyInstance } from 'fastify'
import { findActivity } from '../../core/activities.ts'
import { viewed } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { limitDownloads, sendTable, sendZip, startDownload } from '../../core/download.ts'
import { missing } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { inOrder } from '../../core/groups.ts'
import { askedFor, asPerson, numberIn } from '../../core/http.ts'
import { allow, activity as rights } from '../../rights/index.ts'
import { answersIn } from './answers.ts'
import { filesIn } from './file.ts'
import { filesInside, settingsOf } from './folder.ts'
import { linkOf } from './link.ts'
import { readable, reportable } from './router.ts'

export function http(app: FastifyInstance): void {
  /**
   * The course page opens a link or a file at once, so this address takes the place of the activity's page: it asks for the right, counts
   * as viewing and leads on. What is shown inside its own page goes there, and that page counts it.
   */
  app.get(
    '/activities/:id/open',
    asPerson(async (ctx, request, reply) => {
      const activity = await findActivity(ctx, numberIn(request))
      allow(await rights.view(ctx, activity))
      const target = await targetOf(ctx, activity)
      if (target === null) return reply.redirect(`/activities/${activity.id}`)
      await viewed(ctx, activity)
      return reply.redirect(target)
    }),
  )

  /** A folder as one ZIP. */
  app.get(
    '/activities/:id/files/download',
    asPerson(async (ctx, request, reply) => {
      const { id, title } = await readable(ctx, numberIn(request), 'folder')
      if (!(await settingsOf(ctx, id)).show_download) missing()
      limitDownloads(ctx)
      const inside = await filesInside(ctx, [id])
      return sendZip(
        reply,
        title,
        inside.map(({ folder, name, path }) => ({ name: folder === null ? name : `${folder}/${name}`, path })),
      )
    }),
  )

  /** One line for each option that somebody picked. */
  app.get(
    '/activities/:id/choice-responses/export',
    asPerson(async (ctx, request, reply) => {
      const activity = await reportable(ctx, numberIn(request))
      const group = askedFor(request, 'group')
      // A group that is no number is none of theirs, and that is a 404.
      const answers = inOrder(await answersIn(ctx, activity, group === null ? null : Number(group) || 0))
      await startDownload(ctx, 'choice_responses.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })
      return sendTable(
        reply,
        'csv',
        `${activity.title} responses`,
        ['Name', 'Email', 'Choice', 'Answered (UTC)'],
        answers.map(({ name, email, text, created_at }) => [name, email, text, created_at?.toISOString().slice(0, 16).replace('T', ' ')]),
      )
    }),
  )
}

/** Where a link or a file leads at once, or null when it is shown inside its own page. */
async function targetOf(ctx: PersonContext, { id, type }: { id: number; type: string }): Promise<string | null> {
  if (type === 'link') {
    const link = await linkOf(ctx, id)
    // A header takes no letters like é. This writes them the way an address does.
    return link && link.display !== 'embed' ? new URL(link.url).href : null
  }
  const own = type === 'file' ? (await filesIn(ctx, [id])).get(id) : undefined
  if (!own || own.display === 'embed') return null
  return own.display === 'download' ? `${files.url(own.file)}/download` : files.url(own.file)
}
