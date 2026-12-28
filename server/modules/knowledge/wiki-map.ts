import type { WikiMap } from '../../../shared/knowledge.ts'
import { linksIn, titleKey } from '../../../shared/knowledge-text.ts'
import type { Context } from '../../core/context.ts'
import { me } from '../../rights/facts.ts'
import { type At, openPlace, writtenPages } from './wiki.ts'

/** change: who wrote the newest text, and when. Null in a list of links, where a page may not be written yet. */
type Item = { title: string; written: boolean; level: number; change: { by: string; at: Date | null } | null }

/**
 * The pages of a wiki in one of six ways. linkedFrom: only for "links", the pages that lead to this one.
 * shortcut: reads the text of every page for the links, store them in a table when wikis grow past a few hundred pages.
 */
export async function readMap(ctx: Context, at: At, map: WikiMap): Promise<{ map: WikiMap; hasPages: boolean; items: Item[]; linkedFrom: Item[] }> {
  const place = await openPlace(ctx, at)
  const needsText = map === 'index' || map === 'links' || map === 'orphaned'
  const rows = await writtenPages(ctx, place)
    .select(['wiki_pages.id', 'title', 'title_key', 'writer', 'written_at'])
    .select((eb) => (needsText ? eb.ref('body').as('body') : eb.val('').as('body')))
    .orderBy('title_key')
    .execute()
  const pages = new Map(rows.map((page) => [page.title_key, { ...page, links: linksIn(page.body) }]))

  const item = (page: (typeof rows)[number]): Item => ({ title: page.title, written: true, level: 1, change: { by: page.writer, at: page.written_at } })
  const linked = (key: string, title: string, level = 1): Item => ({ title: pages.get(key)?.title ?? title, written: pages.has(key), level, change: null })
  const linksOf = (key: string) => [...(pages.get(key)?.links ?? [])]
  const answer = (items: Item[], linkedFrom: Item[] = []) => ({ map, hasPages: rows.length > 0, items, linkedFrom })
  const first = titleKey(place.firstPage)
  const here = titleKey(place.title)

  switch (map) {
    case 'list':
      return answer(rows.map(item))
    case 'links':
      return answer(
        linksOf(here).map(([key, title]) => linked(key, title)),
        rows.filter(({ title_key }) => title_key !== here && pages.get(title_key)?.links.has(here)).map(item),
      )
    case 'orphaned': {
      // A link of a page to itself leads nobody there.
      const targets = new Set(rows.flatMap(({ title_key }) => linksOf(title_key).flatMap(([key]) => (key === title_key ? [] : key))))
      return answer(rows.filter(({ title_key }) => title_key !== first && !targets.has(title_key)).map(item))
    }
    case 'updated':
      return answer(rows.toSorted((a, b) => Number(b.written_at) - Number(a.written_at)).map(item))
    case 'mine': {
      const own = await ctx.db
        .selectFrom('wiki_versions')
        .innerJoin('wiki_pages', 'wiki_pages.id', 'wiki_page_id')
        .select('wiki_page_id')
        .distinct()
        .where('wiki_pages.activity_id', '=', at.activityId)
        .where('wiki_versions.user_id', '=', me(ctx))
        .execute()
      const ids = new Set(own.map((version) => version.wiki_page_id))
      return answer(rows.filter((page) => ids.has(page.id)).map(item))
    }
    case 'index': {
      // Every page that can be reached from the first one, once, under the page that leads to it.
      const start = pages.has(first) ? first : here
      const tree: Item[] = []
      const seen = new Set<string>()
      const next = pages.has(start) ? [{ key: start, title: '', level: 1 }] : []
      for (let one = next.pop(); one; one = next.pop()) {
        const { key, title, level } = one
        if (seen.has(key)) continue
        seen.add(key)
        tree.push(linked(key, title, level))
        for (const [to, name] of linksOf(key).toReversed()) next.push({ key: to, title: name, level: level + 1 })
      }
      return answer(tree)
    }
  }
}
