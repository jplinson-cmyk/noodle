import type { GlossaryFormat } from '../../../shared/knowledge.ts'
import { entryUrl } from '../../../shared/knowledge-text.ts'
import type { Answer } from '../../app/api.ts'
import { Badge, FileList, Markdown, TextLink, Time } from '../../ui/index.ts'
import { useGlossaryLinks } from './links.ts'

export type Entry = Answer['knowledge']['glossary']['list']['entries'][number]

type Shown = {
  activityId: number
  courseId: number
  entry: Entry
  format: GlossaryFormat
  /** On its own page, where the title leads nowhere. */
  alone?: boolean
}

/** One entry in the layout that the glossary has. */
export function EntryText({ activityId, courseId, entry, format, alone }: Shown) {
  const { concept, definition, author, changed_at, files, keywords, categories } = entry
  const change = useGlossaryLinks(courseId, entry.id)
  const Title = alone ? 'h2' : 'h3'
  return (
    <>
      {!entry.isApproved && (
        <Badge tone="warning" className="mb-2">
          Waiting for approval
        </Badge>
      )}
      {format === 'continuous' ? (
        <div className="flex flex-wrap gap-x-2">
          <Title className="font-bold wrap-anywhere text-ink">{concept}:</Title>
          <Markdown text={definition} change={change} className="min-w-0" />
        </div>
      ) : (
        <>
          {format === 'faq' && <p className="text-sm font-medium text-muted">Question</p>}
          <Title className="text-xl/6 font-bold wrap-anywhere text-ink">{alone ? concept : <TextLink to={entryUrl(activityId, entry.id)}>{concept}</TextLink>}</Title>
          {author && (
            <p className="mt-1 text-sm wrap-anywhere text-muted">
              By {author}, <Time value={changed_at} />
            </p>
          )}
          {format === 'faq' && <p className="mt-3 text-sm font-medium text-muted">Answer</p>}
          {format !== 'list' && <Markdown text={definition} change={change} className="mt-2" />}
        </>
      )}
      {format !== 'list' && (
        <>
          <FileList files={files} className="mt-3" />
          {keywords.length > 0 && <p className="mt-3 text-sm wrap-anywhere text-muted">Keywords: {keywords.join(', ')}</p>}
          {categories.length > 0 && <p className="mt-1 text-sm wrap-anywhere text-muted">Categories: {categories.join(', ')}</p>}
        </>
      )}
    </>
  )
}
