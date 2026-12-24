import { type Context, once } from '../core/context.ts'
import { marksIn, within } from './activity.ts'
import type { Answer } from './answer.ts'
import type { Row } from './facts.ts'

type ChapterRow = Row<'book_chapters', 'id' | 'activity_id'>

export async function view(ctx: Context, chapter: ChapterRow): Promise<Answer> {
  const seen = await within.view(ctx, chapter.activity_id)
  if (seen !== 'yes' || (await marksIn(ctx, chapter.activity_id))) return seen
  return (await shownChapters(ctx, chapter.activity_id)).has(chapter.id) ? 'yes' : 'missing'
}

export const update = (ctx: Context, chapter: ChapterRow): Promise<Answer> => within.update(ctx, chapter.activity_id)

/** What students may read. A hidden chapter hides its subchapters. */
const shownChapters = (ctx: Context, activityId: number): Promise<Set<number>> =>
  once(ctx, `shown chapters ${activityId}`, async () => {
    const chapters = await ctx.db
      .selectFrom('book_chapters')
      .select(['id', 'is_subchapter', 'is_hidden'])
      .where('activity_id', '=', activityId)
      .orderBy('position')
      .orderBy('id')
      .execute()
    let hiddenAbove = false
    return new Set(
      chapters
        .filter((chapter) => {
          if (!chapter.is_subchapter) hiddenAbove = chapter.is_hidden
          return !hiddenAbove && !chapter.is_hidden
        })
        .map((chapter) => chapter.id),
    )
  })
