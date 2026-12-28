import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type Answer, trpc } from '../../app/api.ts'
import { ActivityIcon, EmptyState, Load, Table, TextLink } from '../../ui/index.ts'
import { GroupSelect, StaffPage, type StaffProps } from './parts.tsx'

export default () => <StaffPage heading="Grade summary" page={Summary} />

/** How each item went: average, lowest and highest. */
function Summary({ courseId, groups, group }: StaffProps) {
  const summary = useQuery(trpc.gradebook.summary.queryOptions({ courseId, group }, { placeholderData: keepPreviousData }))
  return (
    <>
      <GroupSelect groups={groups} group={group} />
      <Load query={summary}>
        {({ items, total }) =>
          items.length === 0 ? (
            <EmptyState icon="chart-bar" title="Nothing to grade yet" />
          ) : (
            <Table
              label="Grade summary"
              head={
                <>
                  <th scope="col">Grade item</th>
                  <th scope="col">Average</th>
                  <th scope="col">Lowest</th>
                  <th scope="col">Highest</th>
                  <th scope="col">Number of grades</th>
                </>
              }
            >
              {items.map((item) => (
                <tr key={item.id}>
                  <th scope="row" className="min-w-48">
                    <span className="flex items-center gap-2">
                      {item.activity && <ActivityIcon icon={item.activity.icon} category={item.activity.category} size={28} />}
                      <TextLink to={`/courses/${courseId}/grades/single?item=${item.id}`}>{item.title}</TextLink>
                    </span>
                  </th>
                  <Four of={item} />
                </tr>
              ))}
              <tr className="font-bold">
                <th scope="row" className="font-bold!">
                  Course total
                </th>
                <Four of={total} />
              </tr>
            </Table>
          )
        }
      </Load>
    </>
  )
}

const Four = ({ of }: { of: Answer['gradebook']['summary']['total'] }) => (
  <>
    <td className="tabular-nums">{of.average}</td>
    <td className="tabular-nums">{of.lowest}</td>
    <td className="tabular-nums">{of.highest}</td>
    <td className="tabular-nums">{of.marks}</td>
  </>
)
