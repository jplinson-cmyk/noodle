import type { Selectable } from 'kysely'
import { type AnswerRow, isJump, newRow, type PageForm, type PageType } from '../../../shared/lesson.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import type { DB } from '../../db/client.ts'

/** The only writer of lesson pages. Callers ask for the right first. */

export type Page = Omit<Selectable<DB['lesson_pages']>, 'type' | 'answers'> & { type: PageType; answers: AnswerRow[] }

/** Noodle 1 kept points as text, and left out what a type does not use. */
const asPage = (row: Selectable<DB['lesson_pages']>): Page => ({
  ...row,
  type: row.type as PageType,
  answers: (row.answers as Partial<AnswerRow>[]).map((one) => newRow({ ...one, points: Number(one.points) || 0, jump: String(one.jump ?? 'next') })),
})

/** The pages of a lesson in order. */
export async function pagesOf(ctx: Context, activityId: number): Promise<Page[]> {
  const rows = await ctx.db.selectFrom('lesson_pages').selectAll().where('activity_id', '=', activityId).where('deleted_at', 'is', null).orderBy('position').orderBy('id').execute()
  return rows.map(asPage)
}

/** 404 when it belongs to another lesson or was deleted. */
export const pageIn = (pages: Page[], id: number): Page => found(pages.find((page) => page.id === id))

/** Two people who change the order at once wait for each other. */
const hold = (ctx: Context, activityId: number) => ctx.db.selectFrom('lessons').select('activity_id').where('activity_id', '=', activityId).forUpdate().execute()

type Values = Pick<Page, 'type' | 'title' | 'body' | 'in_menu' | 'allows_several' | 'answers'>
const stored = (page: Values) => ({
  type: page.type,
  title: page.title,
  body: page.body,
  in_menu: page.in_menu,
  allows_several: page.type === 'choice' && page.allows_several,
  answers: JSON.stringify(page.answers),
  updated_at: new Date(),
})

function checkJumps(pages: Page[], answers: AnswerRow[]): void {
  const lost = answers.findIndex((row) => !isJump(row.jump) && !pages.some((page) => String(page.id) === row.jump))
  if (lost >= 0) fieldErrors({ [`answers.${lost}.jump`]: 'Choose where it leads.' })
}

/** after: the page before it, or null for the start. One that was deleted meanwhile still says where. */
async function insert(ctx: Context, activityId: number, after: number | null, page: Values): Promise<number> {
  return inTransaction(ctx, async (ctx) => {
    await hold(ctx, activityId)
    const before =
      after === null
        ? null
        : found(await ctx.db.selectFrom('lesson_pages').select(['position', 'deleted_at']).where('id', '=', after).where('activity_id', '=', activityId).executeTakeFirst())
    const position = before ? before.position + (before.deleted_at ? 0 : 1) : 0
    await ctx.db
      .updateTable('lesson_pages')
      .set((eb) => ({ position: eb('position', '+', 1) }))
      .where('activity_id', '=', activityId)
      .where('position', '>=', position)
      .execute()
    const { id } = await ctx.db
      .insertInto('lesson_pages')
      .values({ ...stored(page), activity_id: activityId, position, created_at: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow()
    return id
  })
}

export async function addPage(ctx: Context, activityId: number, after: number | null, page: PageForm): Promise<number> {
  checkJumps(await pagesOf(ctx, activityId), page.answers)
  return insert(ctx, activityId, after, page)
}

/** The type never changes: the answers would not fit. */
export async function changePage(ctx: Context, activityId: number, id: number, page: PageForm): Promise<void> {
  const pages = await pagesOf(ctx, activityId)
  if (pageIn(pages, id).type !== page.type) fieldErrors({ type: 'The kind of page cannot change.' })
  checkJumps(pages, page.answers)
  await ctx.db.updateTable('lesson_pages').set(stored(page)).where('id', '=', id).execute()
}

/** A copy right after it. */
export const copyPage = (ctx: Context, page: Page): Promise<number> =>
  insert(ctx, page.activity_id, page.id, { ...page, title: `${page.title} (copy)`.slice(0, 200).toWellFormed() })

/** Its row stays, for the answers that people gave. */
export async function deletePage(ctx: Context, id: number): Promise<void> {
  await ctx.db.updateTable('lesson_pages').set({ deleted_at: new Date() }).where('id', '=', id).execute()
}

/** One place up or down. Nothing happens at the ends. */
export async function movePage(ctx: Context, activityId: number, id: number, by: -1 | 1): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await hold(ctx, activityId)
    const pages = await pagesOf(ctx, activityId)
    const at = pages.indexOf(pageIn(pages, id))
    const [page, other] = [pages[at], pages[at + by]]
    if (!page || !other) return
    pages[at] = other
    pages[at + by] = page
    // Copies and deleted pages can leave gaps or doubles, so everything gets its number again.
    for (const [position, one] of pages.entries()) if (one.position !== position) await ctx.db.updateTable('lesson_pages').set({ position }).where('id', '=', one.id).execute()
  })
}

/** Copies every page to another lesson. A jump to a page leads to its copy. */
export async function copyPages(ctx: Context, from: number, to: number): Promise<void> {
  const pages = await pagesOf(ctx, from)
  const copies = new Map<number, number>()
  for (const page of pages) {
    const { id } = await ctx.db
      .insertInto('lesson_pages')
      .values({ ...stored(page), activity_id: to, position: page.position, created_at: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow()
    copies.set(page.id, id)
  }
  // Only now every copy has a number.
  for (const page of pages) {
    if (page.answers.every((row) => isJump(row.jump))) continue
    const answers = page.answers.map((row) => (isJump(row.jump) ? row : { ...row, jump: String(copies.get(Number(row.jump)) ?? 'next') }))
    await ctx.db
      .updateTable('lesson_pages')
      .set({ answers: JSON.stringify(answers) })
      .where('id', '=', copies.get(page.id) as number)
      .execute()
  }
}
