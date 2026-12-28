import { useMutation, useQuery } from '@tanstack/react-query'
import { fieldTypes, fieldVisibilities } from '../../../shared/accounts.ts'
import { canBeUnique, counted, fieldForm } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Badge, Button, Checkbox, DateTimeField, EmptyState, Form, Input, Load, Modal, PageHeader, Select, Table, Textarea, toast, useForm } from '../../ui/index.ts'
import { crumbs, FormButtons } from './parts.tsx'

type Field = Answer['directory']['fields']['list'][number]

export default function Fields() {
  const list = useQuery(trpc.directory.fields.list.queryOptions())
  const { fields: api } = trpc.directory
  const move = useMutation(api.move.mutationOptions(told))
  const remove = useMutation(api.remove.mutationOptions({ ...told, onSuccess: () => toast('Field deleted.', 'success') }))
  return (
    <Load query={list} whole>
      {(fields) => (
        <>
          <PageHeader
            title="User profile fields"
            breadcrumbs={crumbs('Users', { label: 'User profile fields' })}
            actions={
              <Modal
                title="Create a new profile field"
                trigger={
                  <Button variant="primary" icon="plus">
                    Create a new profile field
                  </Button>
                }
              >
                {(close) => <FieldForm field={null} done={close} />}
              </Modal>
            }
          >
            Extra questions about each person, such as a student number or a house.
          </PageHeader>
          {fields.length === 0 ? (
            <EmptyState icon="identification" title="No extra fields yet" />
          ) : (
            <Table
              label="User profile fields"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col" className="max-sm:hidden">
                    Type
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Who sees it
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Answers
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {fields.map((field, i) => (
                <tr key={field.id}>
                  <th scope="row">
                    <span className="flex flex-wrap items-center gap-1">
                      <span className="me-1 wrap-anywhere">{field.name}</span>
                      {field.required && <Badge tone="info">Required</Badge>}
                      {field.locked && <Badge>Locked</Badge>}
                      {field.unique_values && <Badge>Unique</Badge>}
                      {field.on_signup && <Badge>At registration</Badge>}
                    </span>
                    <span className="block text-sm font-normal wrap-anywhere text-muted">
                      {field.shortname}
                      <span className="sm:hidden">, {fieldTypes[field.type]}</span>
                    </span>
                  </th>
                  <td className="max-sm:hidden">{fieldTypes[field.type]}</td>
                  <td className="max-sm:hidden">{fieldVisibilities[field.visibility]}</td>
                  <td className="max-sm:hidden">{field.answers}</td>
                  <td className="w-px whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="arrow-up"
                      disabled={i === 0 || move.isPending}
                      aria-label={`Move ${field.name} up`}
                      onClick={() => move.mutate({ fieldId: field.id, step: -1 })}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="arrow-down"
                      disabled={i === fields.length - 1 || move.isPending}
                      aria-label={`Move ${field.name} down`}
                      onClick={() => move.mutate({ fieldId: field.id, step: 1 })}
                    />
                    <Modal title="Edit profile field" trigger={<Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${field.name}`} />}>
                      {(close) => <FieldForm field={field} done={close} />}
                    </Modal>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label={`Delete ${field.name}`}
                      confirm={`Delete ${field.name} and ${counted(field.answers, 'answer', 'answers')}? This cannot be undone.`}
                      onClick={() => remove.mutate({ fieldId: field.id })}
                    />
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Load>
  )
}

const empty = {
  name: '',
  shortname: '',
  type: 'text',
  options: '',
  visibility: 'user',
  default_value: '',
  required: false,
  locked: false,
  on_signup: false,
  unique_values: false,
} as const

function FieldForm({ field, done }: { field: Field | null; done: () => void }) {
  const { name, shortname, type, options, visibility, default_value, required, locked, on_signup, unique_values } = field ?? empty
  const form = useForm(fieldForm, trpc.directory.fields.save.mutationOptions(), {
    values: { name, shortname, type, options, visibility, default_value, required, locked, on_signup, unique_values },
    input: (form) => ({ fieldId: field?.id ?? null, form }),
    saved: 'Field saved.',
    done,
  })
  const now = form.values
  const about = { label: 'Default', description: 'Optional. Already filled in when the person has not answered.', ...form.field('default_value') }
  return (
    <Form form={form} className="flex flex-col gap-4">
      <Input label="Name" required maxLength={150} {...form.field('name')} />
      <Input
        label="Short name"
        description="Used in upload files, such as student_number."
        required
        maxLength={50}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...form.field('shortname')}
      />
      <Select
        label="Type"
        options={fieldTypes}
        disabled={field !== null}
        description={field && 'The type cannot change once the field exists.'}
        {...form.field('type')}
        onChange={(type) => {
          form.set('type', type)
          // A default of another type would be refused.
          form.set('default_value', '')
        }}
      />
      {now.type === 'menu' && <Textarea label="Choices" description="One on each line." rows={5} required maxLength={5000} {...form.field('options')} />}
      <Select label="Who sees it" options={fieldVisibilities} {...form.field('visibility')} />
      {now.type === 'checkbox' ? (
        <Select label="Default" empty="Not ticked" options={{ 1: 'Ticked' }} {...form.field('default_value')} onChange={(value) => form.set('default_value', value ?? '')} />
      ) : canBeUnique(now.type) && now.unique_values ? null : now.type === 'date' ? (
        <DateTimeField date {...about} onChange={(value) => form.set('default_value', value ?? '')} />
      ) : (
        <Input maxLength={255} {...about} />
      )}
      <Checkbox label="Required" description="People fill it in before they can go on using the site." {...form.field('required')} />
      <Checkbox label="Locked" description="Only administrators can change the answer." {...form.field('locked')} />
      {now.required && now.locked && (
        <Alert tone="warning">People cannot fill in a locked field themselves, so nobody is stopped by it. An administrator or an upload has to give the answer.</Alert>
      )}
      <Checkbox label="Ask at registration" description="Shown on the page where people make their own account." {...form.field('on_signup')} />
      {canBeUnique(now.type) && (
        <Checkbox
          label="Every answer is different"
          description="Two people cannot give the same answer, such as a student number. The default is not used."
          {...form.field('unique_values')}
        />
      )}
      <FormButtons />
    </Form>
  )
}
