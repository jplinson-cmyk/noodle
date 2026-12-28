import { useQuery } from '@tanstack/react-query'
import { ActivityPage } from '../../../../web/app/activity.tsx'
import { useNumber } from '../../../../web/app/address.ts'
import { Button, EmptyState } from '../../../../web/ui/index.ts'
import { trpc } from './api.ts'
import { Items, ProgressLine } from './items.tsx'
import { useTicking } from './ticking.ts'

const howItWorks = {
  student: 'Students tick this list themselves. In its settings a teacher can choose to tick it for them.',
  teacher: null,
  both: 'The student ticks too, but only your tick counts as done.',
}

/** The list of one student, for staff. */
export default function StudentPage() {
  const [activityId, userId] = [useNumber('activity'), useNumber('user')]
  const query = useQuery(trpc.student.queryOptions({ activityId, userId }))
  const { waiting, tick } = useTicking(trpc.tickForStudent.mutationOptions())
  return (
    <ActivityPage activityId={activityId} query={query} heading={query.data?.name ?? 'Student'}>
      {(list) => (
        <div className="space-y-6">
          <Button variant="ghost" icon="chevron-left" className="-ms-4 text-accent-content" to={`/addons/checklist/activities/${activityId}/overview`}>
            All students
          </Button>
          {list.items.length === 0 ? (
            <EmptyState icon="check-circle" title="This list has no items yet" />
          ) : (
            <>
              {list.progress.all > 0 && (
                <div role="status">
                  <ProgressLine progress={list.progress} />
                </div>
              )}
              {howItWorks[list.who] && <p className="text-muted">{howItWorks[list.who]}</p>}
              <Items list={list} level="h3" waiting={waiting} onTick={(itemId, on) => tick({ activityId, userId, itemId, on })} />
            </>
          )}
        </div>
      )}
    </ActivityPage>
  )
}
