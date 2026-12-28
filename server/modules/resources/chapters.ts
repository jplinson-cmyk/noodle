import { type Selectable, sql } from 'kysely'
import { type ChapterForm, movedChapters } from '../../../shared/resources.ts'
import { bodyImages } from '../../core/body-images.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'

/**
 * The chapters of a book. They are one flat list: a subchapter belongs to the nearest chapter above it, so the first is never one.
 * Callers ask for the right first.
 */
export type Chapter = Selectable<DB['book_chapters']>
type InOrder = Pick<Chapter, 'id' | 'title' | 'is_subchapter' | 'is_hidden'>

const inOrder = (ctx: Context, activityId: number) => ctx.db.selectFrom('book_chapters').where('activity_id', '=', activityId).orderBy('position').orderBy('id')

/** Without the texts, which can be long. */
export const chaptersOf = (ctx: Context, activityId: number): Promise<InOrder[]> => inOrder(ctx, activityId).select(['id', 'title', 'is_subchapter', 'is_hidden']).execute()

export const chapterIn = async (ctx: Context, activityId: number, id: number): Promise<Chapter> =>
  found(await ctx.db.selectFrom('book_chapters').selectAll().where('id', '=', id).where('activity_id', '=', activityId).executeTakeFirst())

/**
 * The table of contents. A hidden chapter hides its subchapters, and what is hidden has no number. staff: with the hidden ones.
 * own: the chapter itself was hidden, not the one above it.
 */
export function outline(chapters: InOrder[], staff: boolean) {
  let hiddenAbove = false
  let [main, sub] = [0, 0]
  return chapters
    .map(({ id, title, is_subchapter, is_hidden: own }) => {
      if (!is_subchapter) hiddenAbove = own
      const hidden = hiddenAbove || own
      if (!hidden) [main, sub] = is_subchapter ? [main, sub + 1] : [main + 1, 0]
      return { id, title, is_subchapter, own, hidden, number: hidden ? null : is_subchapter ? `${main}.${sub}` : String(main) }
    })
    .filter((row) => staff || !row.hidden)
}

/** This chapter and its subchapters. A subchapter stands alone. */
function withSubchapters<Row extends { id: number; is_subchapter: boolean }>(chapters: Row[], id: number): Row[] {
  const [chapter, ...after] = chapters.slice(chapters.indexOf(found(chapters.find((one) => one.id === id)))) as [Row, ...Row[]]
  if (chapter.is_subchapter) return [chapter]
  const next = after.findIndex((one) => !one.is_subchapter)
  return [chapter, ...(next < 0 ? after : after.slice(0, next))]
}

/** One change to the order of a book at a time, or two teachers leave gaps and doubles. */
const changeBook = <Value>(ctx: PersonContext, activityId: number, work: (ctx: PersonContext) => Promise<Value>): Promise<Value> =>
  inTransaction(ctx, async (ctx) => {
    await ctx.db.selectFrom('books').select('activity_id').where('activity_id', '=', activityId).forUpdate().execute()
    return work(ctx)
  })

const renumber = (ctx: Context, ids: number[]) =>
  sql`update book_chapters set position = places.place - 1
    from unnest(${ids}::bigint[]) with ordinality as places(id, place) where book_chapters.id = places.id`.execute(ctx.db)

/** The chapter of this form: new after `after` or at the end, or the one that exists. */
export async function saveChapter(
  ctx: PersonContext,
  activityId: number,
  at: { chapterId: number } | { after: number | null },
  { image, image_alt, ...form }: ChapterForm,
): Promise<number> {
  return changeBook(ctx, activityId, async (ctx) => {
    const id = 'chapterId' in at ? (await chapterIn(ctx, activityId, at.chapterId)).id : await add(ctx, activityId, at.after, form.is_subchapter)
    const body = image ? await bodyImages.append(ctx, ['book_chapter', id], form.body, { upload: image, alt: image_alt, field: 'image' }) : form.body
    const [first] = await chaptersOf(ctx, activityId)
    await ctx.db
      .updateTable('book_chapters')
      .set({ title: form.title, body, is_subchapter: form.is_subchapter && first?.id !== id, updated_at: new Date() })
      .where('id', '=', id)
      .execute()
    await bodyImages.prune(ctx, ['book_chapter', id], body)
    return id
  })
}

/** An empty chapter in its place. A main one goes below the subchapters that are there already. */
async function add(ctx: Context, activityId: number, after: number | null, isSubchapter: boolean): Promise<number> {
  const chapters = await chaptersOf(ctx, activityId)
  let place = chapters.length
  if (after !== null) {
    place = chapters.indexOf(found(chapters.find((chapter) => chapter.id === after))) + 1
    while (!isSubchapter && chapters[place]?.is_subchapter) place++
  }
  const { id } = await ctx.db
    .insertInto('book_chapters')
    .values({ activity_id: activityId, title: '', body: '', position: chapters.length, created_at: new Date() })
    .returning('id')
    .executeTakeFirstOrThrow()
  await renumber(ctx, chapters.map((chapter) => chapter.id).toSpliced(place, 0, id))
  return id
}

export const moveChapter = (ctx: PersonContext, activityId: number, id: number, step: -1 | 1): Promise<void> =>
  changeBook(ctx, activityId, async (ctx) => {
    await chapterIn(ctx, activityId, id)
    const moved = movedChapters(await chaptersOf(ctx, activityId), id, step)
    if (moved) {
      await renumber(
        ctx,
        moved.map((chapter) => chapter.id),
      )
    }
  })

export async function hideChapter(ctx: Context, activityId: number, id: number, hidden: boolean): Promise<void> {
  await chapterIn(ctx, activityId, id)
  await ctx.db.updateTable('book_chapters').set({ is_hidden: hidden, updated_at: new Date() }).where('id', '=', id).execute()
}

/** With its subchapters and pictures, for good. Gives the ids of what is gone. */
export const deleteChapter = (ctx: PersonContext, activityId: number, id: number): Promise<number[]> =>
  changeBook(ctx, activityId, async (ctx) => {
    const doomed = withSubchapters(await chaptersOf(ctx, activityId), id).map((chapter) => chapter.id)
    await files.remove(ctx, ...(await files.of(ctx, 'book_chapter', doomed)))
    await ctx.db.deleteFrom('book_chapters').where('id', '=', oneOf(doomed)).execute()
    return doomed
  })

/** For a copied book. */
export async function copyChapters(ctx: Context, fromId: number, toId: number): Promise<void> {
  for (const { id, ...chapter } of await inOrder(ctx, fromId).selectAll().execute()) {
    const copy = await ctx.db
      .insertInto('book_chapters')
      .values({ ...chapter, activity_id: toId })
      .returning('id')
      .executeTakeFirstOrThrow()
    const body = await bodyImages.copy(ctx, ['book_chapter', id], ['book_chapter', copy.id], chapter.body)
    if (body !== chapter.body) await ctx.db.updateTable('book_chapters').set({ body }).where('id', '=', copy.id).execute()
  }
}

/** For paper: the whole book, or one chapter with its subchapters. Copies are handed out, so hidden chapters stay out for staff, too. */
export async function chaptersToPrint(ctx: Context, activityId: number, chapterId: number | null) {
  const texts = new Map((await inOrder(ctx, activityId).select(['id', 'body']).execute()).map(({ id, body }) => [id, body]))
  const rows = outline(await chaptersOf(ctx, activityId), false).map((row) => ({ ...row, body: texts.get(row.id) ?? '' }))
  return chapterId === null ? rows : withSubchapters(rows, chapterId)
}
