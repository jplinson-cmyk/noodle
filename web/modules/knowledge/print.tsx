import { useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Load, Markdown, PrintPage } from '../../ui/index.ts'

/** Every approved entry on one plain page. */
export default function PrintGlossary() {
  const activityId = useNumber('activity')
  const query = useQuery(trpc.knowledge.glossary.print.queryOptions({ activityId }))
  return (
    <Load query={query} whole>
      {({ course, title, entries }) => (
        <PrintPage title={title} back={`/activities/${activityId}`}>
          <header className="mb-6">
            <p className="text-muted">{course}</p>
            <h1 className="text-3xl font-bold wrap-anywhere">{title}</h1>
          </header>
          {entries.length === 0 && <p>No entries yet.</p>}
          <div className="space-y-6">
            {entries.map(({ id, concept, author, definition, keywords }) => (
              <article key={id} className="break-inside-avoid">
                <h2 className="text-xl font-bold wrap-anywhere">{concept}</h2>
                {author && <p className="text-sm wrap-anywhere text-muted">By {author}</p>}
                <Markdown text={definition} />
                {keywords.length > 0 && <p className="text-sm wrap-anywhere text-muted">Keywords: {keywords.join(', ')}</p>}
              </article>
            ))}
          </div>
        </PrintPage>
      )}
    </Load>
  )
}
