import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Alert, Button, EmptyState, Load } from '../../../../web/ui/index.ts'
import { type Answer, trpc } from './api.ts'
import { Items, ProgressLine } from './items.tsx'
import { useTicking } from './ticking.ts'

/** The list on the page of the activity. */
export default function ChecklistView({ activityId }: { activityId: number }) {
  return <Load query={useQuery(trpc.show.queryOptions({ activityId }))}>{(list) => <List activityId={activityId} list={list} />}</Load>
}

const howItWorks = {
  student: null,
  teacher: 'Your teacher ticks this list for you.',
  both: 'Tick what you have done. Your teacher then ticks it too, and only that counts as done.',
}

function List({ activityId, list }: { activityId: number; list: Answer['show'] }) {
  const { items, reader, progress, who, isOutOfLine, canChange } = list
  const { waiting, tick } = useTicking(trpc.tick.mutationOptions())
  const { mutate: settle } = useMutation(trpc.settle.mutationOptions())
  useEffect(() => {
    if (isOutOfLine) settle({ activityId })
  }, [isOutOfLine, activityId, settle])

  if (items.length === 0) {
    return <EmptyState icon="check-circle" title="This list has no items yet" actions={canChange && <Button to={`/activities/${activityId}/edit`}>Add items</Button>} />
  }
  return (
    <div className="space-y-6">
      {reader && progress.all > 0 && (
        <div role="status" className="space-y-3">
          <ProgressLine progress={progress} />
          {progress.done === progress.all && (
            <Alert tone="success" role="none">
              You have done everything on this list that you must do.
            </Alert>
          )}
        </div>
      )}
      {reader && howItWorks[who] && <p className="text-muted">{howItWorks[who]}</p>}
      <Items list={list} level="h2" waiting={waiting} onTick={(itemId, on) => tick({ activityId, itemId, on })} />
    </div>
  )
}
