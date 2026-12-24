import { isQuestion, isSignpost, type PageType } from '../../../shared/lesson.ts'
import type { Page } from './pages.ts'

type Place = Pick<Page, 'id' | 'type' | 'answers'>

export const anyOf = <Item>(items: Item[]): Item | null => items[Math.floor(Math.random() * items.length)] ?? null

/** Finds the page a jump leads to. Null means the end of the lesson. seen: the ids of the pages this attempt has shown. */
export function navigator<One extends Place>(pages: One[], seen: ReadonlySet<number> = new Set()) {
  const at = (index: number): One | null => pages[index] ?? null
  const placeOf = (page: Place): number => pages.findIndex((one) => one.id === page.id)

  /** One jump, which may lead to a signpost. */
  function step(from: One, jump: string): One | null {
    const place = placeOf(from)
    // A page that was deleted leads on instead of to a dead end.
    if (/^\d+$/.test(jump)) return pages.find((page) => page.id === Number(jump)) ?? at(place + 1)
    if (jump === 'this') return from
    if (jump === 'end') return null
    if (jump === 'previous') return pages.slice(0, place).findLast((page) => !isSignpost(page.type)) ?? from
    if (jump === 'unseen' || jump === 'random') return pick(place, jump === 'unseen')
    return at(place + 1)
  }

  /** Signposts are never shown: go where they point. */
  function land(page: One | null): One | null {
    // They can point at each other in a circle; that ends the lesson.
    for (let steps = 0; page && isSignpost(page.type); steps++) {
      if (steps > pages.length) return null
      const jump = page.answers[0]?.jump ?? 'next'
      page = page.type === 'cluster' ? pick(placeOf(page), jump !== 'random') : step(page, jump === 'this' ? 'next' : jump)
    }
    return page
  }

  /** A question from the cluster or branch around this place, or the page after it when none is left. */
  function pick(place: number, unseenOnly: boolean): One | null {
    const [from, to] = around(place)
    const questions = pages.slice(from, to).filter((page) => isQuestion(page.type) && page.id !== pages[place]?.id && !(unseenOnly && seen.has(page.id)))
    // Past the end of a cluster; an end of branch still says where to go.
    return anyOf(questions) ?? at(pages[to]?.type === 'end_of_cluster' ? to + 1 : to)
  }

  /** The first place inside and the first place after. */
  function around(place: number): [from: number, to: number] {
    const inside = (start: PageType, ends: PageType[], closes: PageType): [number, number] | null => {
      for (let i = place; i >= 0 && !(pages[i]?.type === closes && i < place); i--) {
        if (pages[i]?.type !== start) continue
        const to = pages.findIndex((page, index) => index > place && ends.includes(page.type))
        return [i + 1, to < 0 ? pages.length : to]
      }
      return null
    }
    return inside('cluster', ['end_of_cluster'], 'end_of_cluster') ?? inside('content', ['content', 'end_of_branch'], 'end_of_branch') ?? [0, pages.length]
  }

  return { first: () => land(at(0)), follow: (from: One, jump: string) => land(step(from, jump)) }
}
