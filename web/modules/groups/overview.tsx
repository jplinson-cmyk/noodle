import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Load, Select, useList } from '../../ui/index.ts'
import { GroupsHeader, GroupTable, listed } from './parts.tsx'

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
          <GroupTable
            label="Groups overview"
            count={groups.length}
            rows={[
              ...groups.map((group) => ({ ...group, groupings: listed(group.groupings, 'No grouping') })),
              ...(without ? [{ id: 'none', name: 'No group', groupings: '-', people: without }] : []),
            ]}
          />
        </>
      )}
    </Load>
  )
}
