import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, EmptyState, GroupMenu, Load, Pagination, Table, TextLink, Time, useList } from '../../ui/index.ts'
import { LateBadge } from './parts.tsx'

type Row = Answer['workshop']['report']['rows'][number]

/** One page of students with what they received and gave. */
export function Report({ activityId }: { activityId: number }) {
  const [list, setList] = useList({ group: 0, page: 1 })
  const report = useQuery(trpc.workshop.report.queryOptions({ activityId, group: list.group || null, page: list.page || 1 }, { placeholderData: keepPreviousData }))
  return (
    <Load query={report}>
      {({ graded, menu, group, max, maxAssessing, rows, total, perPage }) => {
        const title = graded ? 'Grades report' : 'Submissions report'
        return (
          <section aria-labelledby="report" className="space-y-3">
            <h2 id="report" className="text-lg font-bold text-ink">
              {title}
            </h2>
            <GroupMenu menu={menu} value={group} onChange={(group) => setList({ group })} />
            {total === 0 ? (
              <EmptyState icon="users" title="No students here yet" />
            ) : (
              <>
                <Table
                  label={title}
                  head={
                    <>
                      <th scope="col">Name</th>
                      <th scope="col">Submission</th>
                      {graded && (
                        <>
                          <th scope="col">Grades received</th>
                          <th scope="col" className="whitespace-normal">
                            Grade for submission <span className="block font-normal text-muted">of {max}</span>
                          </th>
                          <th scope="col">Grades given</th>
                          {maxAssessing !== null && (
                            <th scope="col" className="whitespace-normal">
                              Grade for assessment <span className="block font-normal text-muted">of {maxAssessing}</span>
                            </th>
                          )}
                        </>
                      )}
                    </>
                  }
                >
                  {rows.map(({ id, name, work, received, points, changed, given, assessing }) => (
                    <tr key={id}>
                      <th scope="row">{name}</th>
                      <td>
                        {work ? (
                          <>
                            <TextLink to={`/activities/${activityId}/workshop/submissions/${work.id}`} className="wrap-anywhere">
                              {work.title}
                            </TextLink>
                            <span className="block text-sm text-muted">
                              <Time value={work.submitted_at} />
                            </span>
                            {work.late && <LateBadge />}
                          </>
                        ) : (
                          <span className="text-muted">No submission</span>
                        )}
                      </td>
                      {graded && (
                        <>
                          <td>
                            <Marks marks={received} word="from" />
                          </td>
                          <td className="tabular-nums">
                            {points ?? '–'} {changed && <Badge>Changed by staff</Badge>}
                          </td>
                          <td>
                            <Marks marks={given} word="to" />
                          </td>
                          {maxAssessing !== null && <td className="tabular-nums">{assessing ?? '–'}</td>}
                        </>
                      )}
                    </tr>
                  ))}
                </Table>
                {graded && maxAssessing !== null && <p className="text-sm text-muted">In brackets: the grade for making that assessment.</p>}
                <Pagination page={list.page || 1} perPage={perPage} total={total} />
              </>
            )}
          </section>
        )
      }}
    </Load>
  )
}

const Marks = ({ marks, word }: { marks: Row['received']; word: 'from' | 'to' }) => (
  <ul className="space-y-1 tabular-nums">
    {marks.map(({ id, points, quality, name }) => (
      <li key={id}>
        {points ?? '–'} {quality !== null && <span className="text-muted">({quality})</span>}{' '}
        <span className="text-sm text-muted">
          {word} {name}
        </span>
      </li>
    ))}
  </ul>
)
