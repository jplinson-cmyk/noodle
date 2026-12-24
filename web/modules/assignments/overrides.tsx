import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { overrideDates } from '../../../shared/assignments.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, DateTimeField, EmptyState, Form, Input, Modal, ModalButtons, ModalClose, Segments, Select, Submit, Table, Time, toast, useForm, useList } from '../../ui/index.ts'

type Page = Answer['assignments']['overrides']
type Override = Page['overrides'][number]
type Kind = 'user' | 'group'

const labels = { opens_at: 'Allow submissions from', due_at: 'Due date', closes_at: 'Cut-off date' } as const
const columns = Object.keys(labels) as (keyof typeof labels)[]

/** Other dates or attempts for one student or one group. */
export default function Overrides() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ for: 'user' })
  const kind: Kind = list.for === 'group' ? 'group' : 'user'
  /** What the dialog is about: one override, or a new one. */
  const [open, setOpen] = useState<Override | 'new' | null>(null)
  const page = useQuery(trpc.assignments.overrides.queryOptions({ activityId, kind }))
  const remove = useMutation(trpc.assignments.deleteOverride.mutationOptions({ ...told, onSuccess: () => toast('Override deleted.', 'success') }))
  const asNormal = <span className="text-muted">As the assignment</span>
  const add = `Add ${kind} override`
  return (
    <ActivityPage activityId={activityId} query={page} heading="Overrides">
      {({ normal, people, overrides }) => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segments label="Kind of override" value={kind} onChange={(kind) => setList({ for: kind })} options={{ user: 'User overrides', group: 'Group overrides' }} />
            <Button variant="primary" disabled={people.length === 0} onClick={() => setOpen('new')}>
              {add}
            </Button>
          </div>
          {overrides.length === 0 ? (
            <EmptyState icon="adjustments-horizontal" title={`No ${kind} overrides yet`}>
              {kind === 'user'
                ? 'Give one student other dates or more attempts.'
                : people.length === 0
                  ? 'This course has no groups.'
                  : 'Give a whole group other dates or more attempts.'}
            </EmptyState>
          ) : (
            <Table
              label={kind === 'user' ? 'User overrides' : 'Group overrides'}
              head={
                <>
                  <th scope="col">{kind === 'user' ? 'User' : 'Group'}</th>
                  {columns.map((column) => (
                    <th key={column} scope="col">
                      {labels[column]}
                    </th>
                  ))}
                  <th scope="col">Maximum attempts</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {overrides.map((override) => (
                <tr key={override.id}>
                  <th scope="row">{override.name}</th>
                  {columns.map((column) => (
                    <td key={column}>{override[column] ? <Time value={override[column]} /> : asNormal}</td>
                  ))}
                  <td>{override.max_attempts ?? asNormal}</td>
                  <td className="whitespace-nowrap">
                    <Button size="sm" variant="ghost" icon="pencil" aria-label={`Edit the override for ${override.name}`} onClick={() => setOpen(override)} />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      confirm="Delete this override? The dates of the assignment apply again."
                      aria-label={`Delete the override for ${override.name}`}
                      onClick={() => remove.mutate({ activityId, id: override.id })}
                    />
                  </td>
                </tr>
              ))}
            </Table>
          )}
          <Modal
            title={open === 'new' ? add : 'Edit override'}
            description="Leave a field empty to keep the setting of the assignment."
            open={open !== null}
            onOpenChange={() => setOpen(null)}
          >
            {open && <OverrideForm activityId={activityId} kind={kind} normal={normal} people={people} override={open === 'new' ? null : open} close={() => setOpen(null)} />}
          </Modal>
        </div>
      )}
    </ActivityPage>
  )
}

const given = overrideDates.extend({ who: z.number().nullable() })
const nothing = { opens_at: null, due_at: null, closes_at: null, max_attempts: null }

function OverrideForm({
  activityId,
  kind,
  normal,
  people,
  override,
  close,
}: Pick<Page, 'normal' | 'people'> & { activityId: number; kind: Kind; override: Override | null; close: () => void }) {
  const form = useForm(given, trpc.assignments.saveOverride.mutationOptions(), {
    values: { who: null, ...(override?.typed ?? nothing) },
    input: (values) => ({ activityId, kind, id: override?.id ?? null, ...values }),
    saved: 'Override saved.',
    done: close,
  })
  const whose = kind === 'user' ? 'User' : 'Group'
  return (
    <Form form={form}>
      {override ? (
        <p>
          <strong>{whose}:</strong> {override.name}
        </p>
      ) : (
        <Select label={whose} empty="Choose..." options={people.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('who')} />
      )}
      {columns.map((column) => (
        <DateTimeField
          key={column}
          label={labels[column]}
          description={<>The assignment: {normal[column] ? <Time value={normal[column]} /> : 'no date'}</>}
          {...form.field(column)}
        />
      ))}
      <Input
        type="number"
        min={1}
        max={30}
        inputClass="max-w-40"
        label="Maximum attempts"
        description={`The assignment: ${normal.max_attempts ?? 'unlimited'}`}
        {...form.field('max_attempts')}
      />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit />
      </ModalButtons>
    </Form>
  )
}
