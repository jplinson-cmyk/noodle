import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { EmptyState, Load, Time } from '../../ui/index.ts'
import { Prose } from '../content/parts.tsx'

export default function Page({ activityId, courseId }: { activityId: number; courseId: number }) {
  const page = useQuery(trpc.resources.page.queryOptions({ activityId }))
  return (
    <Load query={page}>
      {({ body, modifiedAt }) => (
        <div className="space-y-4">
          {body ? <Prose courseId={courseId} text={body} /> : <EmptyState icon="document-text" title="This page is empty" />}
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
