import { completionLabel } from '../../../shared/course.ts'
import { type BookSettings, bookSettings } from '../../../shared/resources.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import { record } from '../../core/completion.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { missing, refuse } from '../../core/errors.ts'
import { canMark, learnsIn } from '../../rights/index.ts'
import { chapterIn, chaptersOf, copyChapters, outline } from './chapters.ts'
import { courseOf, keep } from './common.ts'

const defaults: BookSettings = { numbering: 'numbers', custom_titles: false }

export const settingsOf = async (ctx: Context, activityId: number): Promise<BookSettings> =>
  ((await ctx.db.selectFrom('books').select(['numbering', 'custom_titles']).where('activity_id', '=', activityId).executeTakeFirst()) as BookSettings | undefined) ?? defaults

export const bookType = defineActivityType<BookSettings>({
  key: 'book',
  label: 'Book',
  description: 'Longer reading in chapters, with a table of contents.',
  icon: 'book-open',
  category: 'resource',
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  completionLabel: (rule) => (rule === 'submitted' ? 'Reach the last chapter' : completionLabel(rule)),
  defaults,
  settings: bookSettings,
  load: (ctx, { id }) => settingsOf(ctx, id),
  save: (ctx, { id }, settings) => keep(ctx, 'books', id, settings),
  async duplicate(ctx, from, to) {
    await keep(ctx, 'books', to.id, await settingsOf(ctx, from.id))
    await copyChapters(ctx, from.id, to.id)
  },
})

/** What this person sees of the book, open at this chapter or at the first. */
export async function readBook(ctx: PersonContext, activity: Activity, chapterId: number | null) {
  const course = await courseOf(ctx, activity)
  const [settings, chapters] = [await settingsOf(ctx, activity.id), outline(await chaptersOf(ctx, activity.id), await canMark(ctx, course))]
  const at = chapterId === null ? 0 : chapters.findIndex((chapter) => chapter.id === chapterId)
  if (at < 0) missing()
  const current = chapters[at]
  return {
    ...settings,
    chapters,
    current: current ? { id: current.id, body: (await chapterIn(ctx, activity.id, current.id)).body } : null,
    /** Reading this one finishes the book. The page then says that it was read. */
    finishes: current !== undefined && at === chapters.length - 1 && (await waitsForEnd(ctx, activity)),
  }
}

/** The rule "Reach the last chapter", for a student who has not got there yet. */
async function waitsForEnd(ctx: PersonContext, activity: Activity): Promise<boolean> {
  if (activity.completion_rule !== 'submitted' || !(await learnsIn(ctx, await courseOf(ctx, activity)))) return false
  const done = await ctx.db.selectFrom('activity_completions').select('id').where('activity_id', '=', activity.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
  return done === undefined
}

/** The person reads this chapter, and it is the last one that they can see. */
export async function finishBook(ctx: PersonContext, activity: Activity, chapterId: number): Promise<void> {
  const { chapters } = await readBook(ctx, activity, chapterId)
  if (chapters.at(-1)?.id !== chapterId) refuse()
  await record(ctx, activity, ctx.user.id, 'submitted')
}
