import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { ActivityIcon, Load, PageHeader, Switch, Table, toast } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

export default function ActivityTypesPage() {
  const types = useQuery(trpc.site.activityTypes.queryOptions())
  return (
    <Load query={types} whole>
      {(types) => (
        <>
          <PageHeader title="Activity types" breadcrumbs={adminCrumbs('Plugins', 'Activity types')}>
            {types.filter((type) => type.on).length} of {types.length} are on. Switch one off to keep it out of the list teachers choose from. Activities already in courses keep
            working.
          </PageHeader>
          <Table
            label="Activity types"
            head={
              <>
                <th scope="col">Name</th>
                <th scope="col" className="max-sm:hidden">
                  Kind
                </th>
                <th scope="col">In use</th>
                <th scope="col">On</th>
              </>
            }
          >
            {types.map((type) => (
              <Row key={type.key} type={type} />
            ))}
          </Table>
        </>
      )}
    </Load>
  )
}

function Row({ type }: { type: Answer['site']['activityTypes'][number] }) {
  // The switch stands where it was put until the list has come again.
  const [on, setOn] = useState(type.on)
  useEffect(() => setOn(type.on), [type.on])
  const change = useMutation(
    trpc.site.switchType.mutationOptions({
      onSuccess: (_, { on }) => toast(on ? `${type.label} can be added to courses again.` : `${type.label} can no longer be added to courses.`, 'success'),
      onError: (error) => {
        setOn(type.on)
        toast(failure(error).message, 'danger')
      },
    }),
  )
  return (
    <tr>
      <th scope="row">
        <span className="flex items-center gap-3">
          <ActivityIcon icon={type.icon} category={type.category} size={32} />
          <span>
            {type.label}
            <span className="block text-sm font-normal text-muted">{type.key}</span>
          </span>
        </span>
      </th>
      <td className="capitalize max-sm:hidden">{type.category}</td>
      <td>{type.used}</td>
      <td>
        <Switch
          label={`Teachers can add ${type.label}`}
          hideLabel
          value={on}
          disabled={change.isPending}
          onChange={(on: boolean) => {
            setOn(on)
            change.mutate({ key: type.key, on })
          }}
        />
      </td>
    </tr>
  )
}
