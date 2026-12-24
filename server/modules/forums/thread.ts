import type { DisplayMode } from '../../../shared/forums.ts'
import type { Context } from '../../core/context.ts'
import { type Place, readable } from './forum.ts'

/**
 * The posts of one discussion that the reader may read, in the order they chose. The opening post is on every page. Flat
 * pages count posts; the others count replies to the opening post, with everything under them.
 */
export type Thread = {
  opening: number | null
  /** What a page counts, each with its posts. Depth 1 answers the opening post. */
  units: { id: number; depth: number }[][]
}

export const perPage = 25
/** Deeper replies stay at this indent. */
const deepest = 4

export async function readThread(ctx: Context, place: Place, discussionId: number, mode: DisplayMode): Promise<Thread> {
  // Removed posts are in it too: the page says that something was there.
  const rows = await ctx.db
    .selectFrom('posts')
    .select(['id', 'parent_id'])
    .where('discussion_id', '=', discussionId)
    .where(await readable(ctx, place))
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  return arrange(rows, mode)
}

export function arrange(rows: { id: number; parent_id: number | null }[], mode: DisplayMode): Thread {
  const opening = rows.find((row) => row.parent_id === null)?.id ?? null
  const replies = rows.filter((row) => row.id !== opening)
  if (mode === 'flat-oldest' || mode === 'flat-newest') {
    const units = replies.map(({ id }) => [{ id, depth: 1 }])
    return { opening, units: mode === 'flat-newest' ? units.reverse() : units }
  }

  const known = new Set(rows.map((row) => row.id))
  // A reply to a post that this reader cannot see stands under the opening post.
  const children = Map.groupBy(replies, (row) => (row.parent_id !== null && known.has(row.parent_id) ? row.parent_id : opening))
  const branch = (id: number) => {
    const posts: { id: number; depth: number }[] = []
    // Its own stack, because a long chain of replies could go deeper than calls may.
    const stack = [{ id, depth: 1 }]
    for (let next = stack.pop(); next; next = stack.pop()) {
      const { id, depth } = next
      posts.push({ id, depth: Math.min(depth, deepest) })
      for (const child of (children.get(id) ?? []).toReversed()) stack.push({ id: child.id, depth: depth + 1 })
    }
    return posts
  }
  return { opening, units: (children.get(opening) ?? []).map((row) => branch(row.id)) }
}

/** The posts of one page in order, the opening post at depth 0 first. */
export const pageOf = ({ opening, units }: Thread, page: number): { id: number; depth: number }[] => [
  ...(opening === null ? [] : [{ id: opening, depth: 0 }]),
  ...units.slice((page - 1) * perPage, page * perPage).flat(),
]

/** The page a post is on. 1 when the reader cannot read it or it is not here. */
export function pageWith({ units }: Thread, postId: number): number {
  const index = units.findIndex((unit) => unit.some((post) => post.id === postId))
  return index < 0 ? 1 : Math.floor(index / perPage) + 1
}
