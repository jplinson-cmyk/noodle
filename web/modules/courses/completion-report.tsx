import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { reportOrders } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, EmptyState, FieldGroup, Icon, Pagination, SearchField, Select, Table, Time, useList } from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'

export default function CompletionReport() {
  const courseId = useNumber('course')
  const [{ search, order, page }, setList] = useList({ search: '', order: 'name', page: 1 })
  const report = useQuery(
    trpc.courses.completionReport.queryOptions(
      { courseId, search, order: order === 'completed' ? 'completed' : 'name', page: Math.max(1, page) },
      { placeholderData: keepPreviousData },
    ),
  )
  return (
    <CoursePage
      title="Course completion report"
      query={report}
      actions={
        <Button size="sm" icon="arrow-down-tray" href={`/courses/${courseId}/reports/completion/export`}>
          Download as CSV
        </Button>
      }
    >
      {({ labels, students, total, perPage }) => (
        <>
          <search className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FieldGroup label="Search">
              <SearchField placeholder="Name" value={search} onChange={(search) => setList({ search })} className="w-full" />
            </FieldGroup>
            <Select label="Sort by" options={reportOrders} value={order} onChange={(order: string) => setList({ order })} />
          </search>
          {students.length === 0 ? (
            <EmptyState icon="users" title="No students found">
              {search ? 'Try another name.' : 'There are no students in this course.'}
            </EmptyState>
          ) : (
            <Table
              label="Course completion of each student"
              head={
                <>
                  <th scope="col">Student</th>
                  {labels.map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                  <th scope="col">Completed on</th>
                </>
              }
            >
              {students.map(({ id, name, completedAt, met }) => (
                <tr key={id}>
                  <th scope="row">{name}</th>
                  {labels.map((label, place) => (
                    <td key={label}>
                      {met[place] ? (
                        <span className="inline-flex items-center gap-1 text-success">
                          <Icon name="check" size={16} /> Yes
                        </span>
                      ) : (
                        <span className="text-muted">No</span>
                      )}
                    </td>
                  ))}
                  <td>{completedAt ? <Time value={completedAt} /> : <span className="text-muted">Not finished</span>}</td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </CoursePage>
  )
}
