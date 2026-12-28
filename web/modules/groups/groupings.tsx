import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { groupingForm, groupingGroups, longestText, newGrouping } from '../../../shared/groups.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Button, CheckboxGroup, EmptyState, Form, Input, Load, MarkdownField, Modal, Table, useForm } from '../../ui/index.ts'
import { act, FormButtons } from '../people/parts.tsx'
import { GroupsHeader, listed } from './parts.tsx'

/** The dialog that is open. id null: a new grouping. */
type Open = { what: 'form'; id: number | null } | { what: 'groups'; id: number; name: string }

export default function Groupings() {
  const courseId = useNumber('course')
  const query = useQuery(trpc.groups.groupings.queryOptions({ courseId }))
  useFrame({ courseId: query.data && courseId })
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => setOpen(null)
  const remove = useMutation(trpc.groups.removeGrouping.mutationOptions(act('Grouping deleted. Its groups are kept.')))
  const title = open?.what === 'groups' ? `Groups in ${open.name}` : open?.id ? 'Edit grouping' : 'Create grouping'

  return (
    <Load query={query} whole>
      {({ course, groupings }) => (
        <>
          <GroupsHeader course={course} title="Groupings" />
          {groupings.length === 0 ? (
            <EmptyState icon="rectangle-group" title="No groupings yet">
              A grouping is a set of groups. Pick one in an activity to use only those groups there.
            </EmptyState>
          ) : (
            <Table
              label="Groupings"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col">Groups</th>
                  {course.mayManage && <th scope="col">Edit</th>}
                </>
              }
            >
              {groupings.map(({ id, name, groups }) => (
                <tr key={id}>
                  <th scope="row" className="wrap-anywhere">
                    {name}
                  </th>
                  <td className="wrap-anywhere">{listed(groups, 'No groups')}</td>
                  {course.mayManage && (
                    <td className="whitespace-nowrap">
                      <Button size="sm" variant="ghost" icon="cog-6-tooth" aria-label={`Edit ${name}`} onClick={() => setOpen({ what: 'form', id })} />
                      <Button size="sm" variant="ghost" icon="user-group" aria-label={`Choose the groups in ${name}`} onClick={() => setOpen({ what: 'groups', id, name })} />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="trash"
                        aria-label={`Delete ${name}`}
                        disabled={remove.isPending}
                        confirm={`Delete the grouping ${name}? Its groups are kept.`}
                        onClick={() => remove.mutate({ courseId, groupingId: id })}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          )}
          {course.mayManage && (
            <Button variant="primary" className="mt-4" onClick={() => setOpen({ what: 'form', id: null })}>
              Create grouping
            </Button>
          )}
          <Modal title={title} open={open !== null} onOpenChange={close}>
            {open &&
              (open.id === null ? (
                <GroupingForm courseId={courseId} id={null} values={newGrouping} close={close} />
              ) : (
                <Existing courseId={courseId} id={open.id} what={open.what} close={close} />
              ))}
          </Modal>
        </>
      )}
    </Load>
  )
}

type Own = { courseId: number; close: () => void }
type Grouping = Answer['groups']['grouping']

function Existing({ what, id, ...own }: Own & { id: number; what: Open['what'] }) {
  const query = useQuery(trpc.groups.grouping.queryOptions({ courseId: own.courseId, groupingId: id }))
  return <Load query={query}>{(grouping) => (what === 'form' ? <GroupingForm {...own} id={id} values={grouping.values} /> : <ChooseGroups {...own} id={id} {...grouping} />)}</Load>
}

function GroupingForm({ courseId, id, values, close }: Own & { id: number | null; values: Grouping['values'] }) {
  const form = useForm(groupingForm, trpc.groups.saveGrouping.mutationOptions(), {
    values,
    input: (values) => ({ courseId, groupingId: id, form: values }),
    done: close,
    saved: 'Grouping saved.',
  })
  return (
    <Form form={form}>
      <Input label="Grouping name" required maxLength={150} {...form.field('name')} />
      <Input label="Grouping ID number" maxLength={100} {...form.field('id_number')} />
      <MarkdownField label="Grouping description" rows={4} maxLength={longestText} {...form.field('description')} />
      <FormButtons />
    </Form>
  )
}

function ChooseGroups({ courseId, id, groups, choices, close }: Own & Grouping & { id: number }) {
  const form = useForm(groupingGroups, trpc.groups.chooseGroups.mutationOptions(), {
    values: { groups },
    input: (values) => ({ courseId, groupingId: id, ...values }),
    done: close,
    saved: 'Groups saved.',
  })
  return (
    <Form form={form}>
      {choices.length === 0 ? (
        <p className="text-muted">No groups yet</p>
      ) : (
        <CheckboxGroup label="Groups" options={choices.map((group) => ({ value: group.id, label: group.name }))} {...form.field('groups')} />
      )}
      <FormButtons />
    </Form>
  )
}
