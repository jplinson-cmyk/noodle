import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Load, Select, Table, useList } from '../../ui/index.ts'
import { GroupsHeader, listed } from './parts.tsx'

const named = (rows: { id: number; name: string }[]) => rows.map((row) => ({ value: row.id, label: row.name }))

/** Every group with its members, and who has no group. */
export default function Overview() {
  const courseId = useNumber('course')
  const [list, setList] = useList({ grouping: 0, group: 0 })
  const query = useQuery(trpc.groups.overview.queryOptions({ courseId, ...list }, { placeholderData: keepPreviousData }))
  useFrame({ courseId: query.data && courseId })
  return (
    <Load query={query} whole>
      {({ course, choices, groups, without }) => (
        <>
          <GroupsHeader course={course} title="Overview" tabTitle="Groups overview" />
          <div className="mb-4 grid gap-4 sm:grid-cols-2">
            <Select label="Grouping" empty="All" options={named(choices.groupings)} value={list.grouping || null} onChange={(id) => setList({ grouping: id ?? 0 })} />
            <Select label="Group" empty="All" options={named(choices.groups)} value={list.group || null} onChange={(id) => setList({ group: id ?? 0 })} />
          </div>
          <Table
            label="Groups overview"
            head={
              <>
                <th scope="col">Groups ({groups.length})</th>
                <th scope="col">Groupings</th>
                <th scope="col">Group members</th>
                <th scope="col">User count</th>
              </>
            }
          >
            {groups.map(({ id, name, groupings, people }) => (
              <tr key={id}>
                <th scope="row">{name}</th>
                <td>{listed(groupings, 'No grouping')}</td>
                <td>{listed(people, '-')}</td>
                <td>{people.length}</td>
              </tr>
            ))}
            {without && (
              <tr>
                <th scope="row">No group</th>
                <td>-</td>
                <td>{listed(without, '-')}</td>
                <td>{without.length}</td>
              </tr>
            )}
          </Table>
        </>
      )}
    </Load>
  )
}
