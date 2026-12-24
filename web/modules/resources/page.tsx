import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { EmptyState, Load, Markdown, Time } from '../../ui/index.ts'

export default function Page({ activityId }: { activityId: number }) {
  const page = useQuery(trpc.resources.page.queryOptions({ activityId }))
  return (
    <Load query={page}>
      {({ body, modifiedAt }) => (
        <div className="space-y-4">
          {body ? <Markdown text={body} /> : <EmptyState icon="document-text" title="This page is empty" />}
          {modifiedAt && (
            <p className="text-sm text-muted">
              Last modified: <Time value={modifiedAt} />
            </p>
          )}
        </div>
      )}
    </Load>
  )
}
