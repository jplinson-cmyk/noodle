import { useMutation, useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Badge, Button, Load, PageHeader, Table, Time, toast } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

type Task = Answer['site']['tasks']['tasks'][number]

const states = {
  running: <Badge tone="info">Running</Badge>,
  done: <Badge tone="success">Done</Badge>,
  failed: <Badge tone="danger">Failed</Badge>,
  'cut off': <Badge tone="warning">Stopped halfway</Badge>,
}

export default function TasksPage() {
  const tasks = useQuery(trpc.site.tasks.queryOptions(undefined, { refetchInterval: 15_000 }))
  return (
    <Load query={tasks} whole>
      {({ quiet, tasks }) => (
        <>
          <PageHeader title="Scheduled tasks" breadcrumbs={adminCrumbs('Server', 'Scheduled tasks')}>
            The server runs these by itself.
          </PageHeader>
          {quiet && (
            <Alert tone="warning" className="mb-6">
              No task has run in the last day. The worker has to run on the server, too: npm run worker.
            </Alert>
          )}
          <Table
            label="Scheduled tasks"
            head={
              <>
                <th scope="col">Task</th>
                <th scope="col">Schedule</th>
                <th scope="col">Last run</th>
                <th scope="col">Result</th>
                <th scope="col">Next run</th>
                <th scope="col">Actions</th>
              </>
            }
          >
            {tasks.map((task) => (
              <Row key={task.name} task={task} />
            ))}
          </Table>
        </>
      )}
    </Load>
  )
}

function Row({ task: { name, label, when, next, last } }: { task: Task }) {
  const run = useMutation(
    trpc.site.runTask.mutationOptions({
      ...told,
      onSuccess: (started) => (started ? toast('The task runs in the background. Its result shows here.', 'success') : toast('This task waits or runs already.')),
    }),
  )
  return (
    <tr>
      <th scope="row" className="min-w-40 font-normal wrap-anywhere">
        {label}
      </th>
      <td>{when}</td>
      <td className="whitespace-nowrap">{last ? <Time value={last.at} /> : 'Never'}</td>
      <td>
        {last ? states[last.state] : '–'}
        {last?.state === 'failed' && <span className="mt-1 block max-w-md text-sm wrap-anywhere">{last.output}</span>}
      </td>
      <td className="whitespace-nowrap">
        <Time value={next} />
      </td>
      <td>
        <Button size="sm" busy={run.isPending} aria-label={`Run now: ${label}`} onClick={() => run.mutate({ name })}>
          Run now
        </Button>
      </td>
    </tr>
  )
}
