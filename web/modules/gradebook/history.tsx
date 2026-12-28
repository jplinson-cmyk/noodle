import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { Checkbox, DateTimeField, EmptyState, Load, Pagination, Select, Table, Time, useList } from '../../ui/index.ts'
import { StaffPage, type StaffProps } from './parts.tsx'

export default () => <StaffPage heading="Grade history" page={History} />

type Event = Answer['gradebook']['history']['events'][number]

/** Who changed which grade, and when. */
function History({ courseId, group }: StaffProps) {
  const [list, setList] = useList({ student: 0, item: 0, grader: '', from: '', to: '', revised: 0, page: 1 })
  const filter = {
    student: list.student || null,
    item: list.item || null,
    grader: list.grader === 'none' ? ('none' as const) : Number(list.grader) || null,
    from: list.from || null,
    to: list.to || null,
    revised: list.revised === 1,
    page: Math.max(1, list.page),
  }
  const history = useQuery(trpc.gradebook.history.queryOptions({ courseId, group, ...filter }, { placeholderData: keepPreviousData }))
  return (
    <Load query={history}>
      {({ students, items, graders, events, total, page, perPage }) => (
        <>
          <search className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Select
              label="Student"
              empty="All students"
              options={students.map(({ id, name }) => ({ value: id, label: name }))}
              value={filter.student}
              onChange={(student: number | null) => setList({ student: student ?? 0 })}
            />
            <Select
              label="Grade item"
              empty="All grade items"
              options={items.map(({ id, title }) => ({ value: id, label: title }))}
              value={filter.item}
              onChange={(item: number | null) => setList({ item: item ?? 0 })}
            />
            <Select
              label="Changed by"
              empty="Anybody"
              options={[{ value: 'none', label: 'Automatic' }, ...graders.map(({ id, name }) => ({ value: id, label: name }))]}
              value={filter.grader}
              onChange={(grader: string | number | null) => setList({ grader: String(grader ?? '') })}
            />
            <DateTimeField date label="From" value={filter.from} onChange={(from: string | null) => setList({ from: from ?? '' })} />
            <DateTimeField date label="To" value={filter.to} onChange={(to: string | null) => setList({ to: to ?? '' })} />
            <Checkbox className="pb-2" label="Revised grades only" value={filter.revised} onChange={(on: boolean) => setList({ revised: Number(on) })} />
          </search>
          {events.length === 0 ? (
            <EmptyState icon="clock" title="No grade changes">
              Every change of a grade is listed here.
            </EmptyState>
          ) : (
            <>
              <Events events={events} />
              <Pagination page={page} perPage={perPage} total={total} />
            </>
          )}
        </>
      )}
    </Load>
  )
}

const Events = ({ events }: { events: Event[] }) => (
  <Table
    label="Grade history"
    head={
      <>
        <th scope="col">Date and time</th>
        <th scope="col">Student</th>
        <th scope="col">Grade item</th>
        <th scope="col">Original grade</th>
        <th scope="col">Revised grade</th>
        <th scope="col">Changed by</th>
        <th scope="col">Source</th>
        <th scope="col">Other changes</th>
      </>
    }
  >
    {events.map((event) => (
      <tr key={event.id}>
        <td className="whitespace-nowrap">
          <Time value={event.at} />
        </td>
        <td>{event.student}</td>
        <th scope="row">{event.item}</th>
        <td className="tabular-nums">{event.before}</td>
        <td className="tabular-nums">{event.after}</td>
        <td>{event.by ?? 'Automatic'}</td>
        <td>{event.source}</td>
        <td>{event.changes.join(', ')}</td>
      </tr>
    ))}
  </Table>
)
