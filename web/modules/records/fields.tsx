import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { type FieldInput, type FieldType, fieldSchema, fieldTypes, hasChoices, type RecordField, sortingSchema } from '../../../shared/records.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, Checkbox, EmptyState, Form, Input, Menu, MenuItem, Modal, ModalButtons, ModalClose, Submit, Table, Textarea, useForm } from '../../ui/index.ts'
import { act, Sorting } from './parts.tsx'

type Data = Answer['records']['fields']
/** What the dialog works on. Without a field it makes a new one. */
type Editing = { type: FieldType; field?: RecordField }

export default function FieldsPage() {
  const activityId = useNumber('activity')
  const fields = useQuery(trpc.records.fields.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={fields} heading="Fields">
      {(data) => <Fields activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

function Fields({ activityId, data: { fields, sorting } }: { activityId: number; data: Data }) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const label = editing && fieldTypes[editing.type].label
  return (
    <div className="space-y-6">
      <Menu align="start" trigger={<Button variant="primary" icon="plus" iconEnd="chevron-down" children="Create a field" />}>
        {(Object.keys(fieldTypes) as FieldType[]).map((type) => (
          <MenuItem key={type} icon={fieldTypes[type].icon} onSelect={() => setEditing({ type })}>
            {fieldTypes[type].label}
          </MenuItem>
        ))}
      </Menu>

      {fields.length === 0 ? (
        <Card>
          <EmptyState icon="circle-stack" title="No fields yet" actions={<Button to={`/activities/${activityId}/database/presets`}>Use a preset</Button>}>
            Create the first field above, or start from a ready-made set.
          </EmptyState>
        </Card>
      ) : (
        <>
          <Table
            label="Fields"
            head={['Name', 'Type', 'Required', 'Actions'].map((name) => (
              <th key={name} scope="col" className={onPhone.includes(name) ? undefined : 'max-sm:hidden'}>
                {name}
              </th>
            ))}
          >
            {fields.map((field, index) => (
              <FieldRow
                key={field.id}
                activityId={activityId}
                field={field}
                isFirst={index === 0}
                isLast={index === fields.length - 1}
                onEdit={() => setEditing({ type: field.type, field })}
              />
            ))}
          </Table>
          <DefaultSorting activityId={activityId} fields={fields} sorting={sorting} />
        </>
      )}

      <Modal title={`${editing?.field ? 'Edit field' : 'New field'}: ${label}`} open={editing !== null} onOpenChange={(open) => open || setEditing(null)}>
        {editing && <FieldForm activityId={activityId} {...editing} onClose={() => setEditing(null)} />}
      </Modal>
    </div>
  )
}

/** The other columns stand under the name there, so that the buttons are in sight. */
const onPhone = ['Name', 'Actions']

type Row = { activityId: number; field: RecordField; isFirst: boolean; isLast: boolean; onEdit: () => void }

function FieldRow({ activityId, field: { id: fieldId, name, description, type, is_required }, isFirst, isLast, onEdit }: Row) {
  const move = useMutation(trpc.records.moveField.mutationOptions(act()))
  const remove = useMutation(trpc.records.removeField.mutationOptions(act('Field deleted.')))
  const button = { size: 'sm', variant: 'ghost' } as const
  const label = fieldTypes[type]?.label ?? type
  return (
    <tr>
      <th scope="row" className="min-w-28 wrap-anywhere">
        {name}
        {description && <span className="block text-sm font-normal text-muted">{description}</span>}
        <span className="block text-sm font-normal text-muted sm:hidden">{is_required ? `${label}, required` : label}</span>
      </th>
      <td className="max-sm:hidden">{label}</td>
      <td className="max-sm:hidden">{is_required ? 'Yes' : 'No'}</td>
      <td>
        <div className="flex gap-1">
          <Button {...button} icon="arrow-up" aria-label={`Move ${name} up`} disabled={isFirst || move.isPending} onClick={() => move.mutate({ activityId, fieldId, by: -1 })} />
          <Button {...button} icon="arrow-down" aria-label={`Move ${name} down`} disabled={isLast || move.isPending} onClick={() => move.mutate({ activityId, fieldId, by: 1 })} />
          <Button {...button} icon="pencil" aria-label={`Edit ${name}`} onClick={onEdit} />
          <Button
            {...button}
            icon="trash"
            aria-label={`Delete ${name}`}
            confirm={`Delete the field ${name}? Its answers disappear from every entry.`}
            busy={remove.isPending}
            onClick={() => remove.mutate({ activityId, fieldId })}
          />
        </div>
      </td>
    </tr>
  )
}

function DefaultSorting({ activityId, fields, sorting }: { activityId: number } & Data) {
  const form = useForm(sortingSchema, trpc.records.saveSorting.mutationOptions(), {
    values: sorting,
    input: (values) => ({ activityId, ...values }),
    saved: 'Sorting saved.',
  })
  return (
    <Form form={form} className="flex max-w-2xl flex-wrap items-end gap-4">
      <Sorting
        label="Default sort field"
        fields={fields}
        sort={form.field('sort_by')}
        dir={{ value: form.values.sort_descending ? 'desc' : 'asc', onChange: (dir: string) => form.set('sort_descending', dir === 'desc') }}
      />
      <Submit variant="default">Save</Submit>
    </Form>
  )
}

const formSchema = z.object({ field: fieldSchema })

function FieldForm({ activityId, type, field, onClose }: Editing & { activityId: number; onClose: () => void }) {
  const form = useForm(formSchema, trpc.records.saveField.mutationOptions(), {
    values: {
      field: { type, name: field?.name ?? '', description: field?.description ?? '', is_required: field?.is_required ?? false, choices: field?.choices ?? null } as FieldInput,
    },
    input: (values) => ({ activityId, fieldId: field?.id ?? null, ...values }),
    saved: 'Field saved.',
    done: onClose,
  })
  const choices = form.field('field.choices')
  return (
    <Form form={form}>
      <Input label="Field name" required maxLength={100} {...form.field('field.name')} />
      <Input label="Field description" description="Shown on the form as help." maxLength={255} {...form.field('field.description')} />
      {hasChoices(type) && (
        <Textarea
          label="Choices, one on each line"
          required
          rows={5}
          {...choices}
          value={((choices.value as string[] | null) ?? []).join('\n')}
          onChange={(text: string) => choices.onChange?.(text.split('\n'))}
        />
      )}
      <Checkbox label="Required field" {...form.field('field.is_required')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Save</Submit>
      </ModalButtons>
    </Form>
  )
}
