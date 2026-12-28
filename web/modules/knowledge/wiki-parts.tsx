import { useCallback } from 'react'
import { linkPages, type WikiPlace, wikiUrl } from '../../../shared/knowledge-text.ts'
import type { Answer } from '../../app/api.ts'
import { Markdown, TextLink } from '../../ui/index.ts'

export type Wiki = NonNullable<Answer['knowledge']['wiki']['page']['wiki']>
/** What each tab of a page gets. */
export type Tab = { at: WikiPlace; wiki: Wiki }

/** The text of a page, with the names of other pages as links. */
export function PageText({ at: { activityId, space }, text, unwritten }: { at: WikiPlace; text: string; unwritten: string[] }) {
  const change = useCallback((html: string) => linkPages(html, { activityId, space }, unwritten), [activityId, space, unwritten])
  return <Markdown text={text} change={change} />
}

export const PageLink = ({ at, title, written = true }: { at: WikiPlace; title: string; written?: boolean }) =>
  written ? (
    <TextLink to={wikiUrl({ ...at, title })} className="wrap-anywhere">
      {title}
    </TextLink>
  ) : (
    <TextLink to={wikiUrl({ ...at, title })} title="Not written yet" className="wrap-anywhere text-danger! underline decoration-dashed">
      {title}
      <span className="sr-only"> (not written yet)</span>
    </TextLink>
  )
