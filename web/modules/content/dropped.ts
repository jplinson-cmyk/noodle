import type { Move } from '../../ui/index.ts'

type Leaf = { id: number; inside?: { id: number; activities: Leaf[] } | null }
export type Outline = { collapsed: number[]; sections: { id: number; isGeneral: boolean; activities: Leaf[] }[] }

/** Every list of activities: those of the sections and of what is inside subsections. */
const listsOf = (sections: Outline['sections']) =>
  new Map(sections.flatMap((section) => [section, ...section.activities.flatMap((activity) => activity.inside ?? [])]).map((list) => [list.id, list.activities]))

/** The outline after something was dropped. The places of sections are counted without General, which never moves. */
export function dropped<Shown extends Outline>(shown: Shown, { type, from, to }: Omit<Move, 'id'>): Shown {
  const next = structuredClone(shown)
  if (type === 'section') {
    const general = next.sections.filter((section) => section.isGeneral)
    const rest = next.sections.filter((section) => !section.isGeneral)
    rest.splice(to.index, 0, ...rest.splice(from.index, 1))
    return { ...next, sections: [...general, ...rest] }
  }
  const lists = listsOf(next.sections)
  const moved = lists.get(Number(from.group))?.splice(from.index, 1) ?? []
  lists.get(Number(to.group))?.splice(to.index, 0, ...moved)
  return next
}
