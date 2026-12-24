import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { round } from '../../../shared/grades.ts'
import type { AttemptStatus } from '../../../shared/quizzes.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Badge, EmptyState, Pagination, Select, Table, TextLink, Time, useList } from '../../ui/index.ts'

const statuses: Record<AttemptStatus, string> = { submitted: 'Needs marking', graded: 'Marked', in_progress: 'In progress', abandoned: 'Never submitted' }
const tones = { submitted: 'warning', graded: 'success', in_progress: 'neutral', abandoned: 'neutral' } as const

/** Every attempt at a quiz that this person may see, the newest first. */
export default function Attempts() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ status: '', page: 1 })
  // A word the server does not know shows all.
  const status = list.status in statuses ? (list.status as AttemptStatus) : ''
  const attempts = useQuery(trpc.questions.marking.list.queryOptions({ activityId, status, page: list.page }, { placeholderData: keepPreviousData }))

  return (
    <ActivityPage activityId={activityId} query={attempts} heading="Attempts">
      {({ rows, total, page, perPage }) => (
        <div className="space-y-6">
          <Select
            label="Show"
            className="max-w-xs"
            empty="All attempts"
            options={statuses}
            value={status}
            onChange={(status: string | null) => setList({ status: status ?? '' })}
          />
          {total === 0 ? (
            <EmptyState icon="clipboard-document-list" title={status ? 'No attempts match' : 'No attempts yet'}>
              {status ? 'Choose another filter to see more.' : 'Attempts appear here when students start the quiz.'}
            </EmptyState>
          ) : (
            <div>
              <Table
                label="Quiz attempts"
                head={
                  <>
                    <th scope="col">Student</th>
                    <th scope="col">Attempt</th>
                    <th scope="col">Status</th>
                    <th scope="col">Started</th>
                    <th scope="col">Finished</th>
                    <th scope="col">Points</th>
                    <th scope="col" className="max-sm:hidden">
                      <span className="sr-only">Actions</span>
                    </th>
                  </>
                }
              >
                {rows.map((row) => {
                  const open = !row.own && (
                    <TextLink to={`/attempts/${row.id}/mark`} aria-label={`Open attempt ${row.number} by ${row.name}`}>
                      {row.status === 'submitted' ? 'Mark' : 'Open'}
                    </TextLink>
                  )
                  return (
                    <tr key={row.id}>
                      <th scope="row">
                        {row.name}
                        {/* On a phone the last column is out of sight. */}
                        <span className="block sm:hidden">{open}</span>
                      </th>
                      <td>{row.number}</td>
                      <td>
                        <Badge tone={tones[row.status]}>{statuses[row.status]}</Badge>
                      </td>
                      <td>
                        <Time value={row.started_at} />
                      </td>
                      <td>
                        <Time value={row.submitted_at} />
                      </td>
                      <td>{row.status === 'graded' ? `${round(row.earned ?? 0, 2)} of ${round(row.possible ?? 0, 2)}` : '\u2013'}</td>
                      <td className="max-sm:hidden">{open}</td>
                    </tr>
                  )
                })}
              </Table>
              <Pagination page={page} perPage={perPage} total={total} />
            </div>
          )}
        </div>
      )}
    </ActivityPage>
  )
}
