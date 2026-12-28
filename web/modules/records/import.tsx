import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { fieldTypes, importSchema, isSeveral, mostRows, type RecordField } from '../../../shared/records.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, FileField, Form, Select, Submit, toast, useForm } from '../../ui/index.ts'

export default function ImportPage() {
  const activityId = useNumber('activity')
  const form = useQuery(trpc.records.importForm.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={form} heading="Import entries">
      {(data) => <ImportForm activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

const about = (field: RecordField): string =>
  [fieldTypes[field.type]?.label, field.is_required && 'required', field.type === 'date' && 'for example 2026-03-31', isSeveral(field) && 'put | between several choices']
    .filter(Boolean)
    .join(' · ')

function ImportForm({ activityId, data: { columns, leftOut, groups } }: { activityId: number; data: Answer['records']['importForm'] }) {
  const navigate = useNavigate()
  const form = useForm(importSchema, trpc.records.importRows.mutationOptions(), {
    values: { csv: null, group: null },
    input: (values) => ({ activityId, ...values }),
    done: (added) => {
      toast(added === 1 ? 'One entry added.' : `${added} entries added.`, 'success')
      navigate(`/activities/${activityId}`)
    },
  })
  return (
    <Form form={form}>
      <Card className="space-y-6">
        <p>Use a CSV file with the field names in the first row. Each row below becomes one entry in your name, approved at once. If a row has a mistake, nothing is imported.</p>
        <div>
          <p className="font-semibold text-ink">Columns this database knows</p>
          <ul className="mt-1 list-disc ps-6">
            {columns.map((field) => (
              <li key={field.id} className="wrap-anywhere">
                {field.name} <span className="text-muted">&middot; {about(field)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">Other columns are ignored. Pictures and files cannot be imported.</p>
        </div>
        {leftOut.length > 0 && <Alert tone="warning">These required fields stay empty: {leftOut.join(', ')}. Add the files later by editing each entry.</Alert>}
        {groups.length > 0 && (
          <Select label="Group" empty="Everyone" selectClass="max-w-md" options={groups.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('group')} />
        )}
        {/* What is wrong with the rows comes as one line for each. */}
        <FileField
          className="[&_.text-error]:whitespace-pre-line"
          label="CSV file"
          required
          accept=".csv,.txt"
          description={`Up to 2 MB and ${mostRows} rows.`}
          {...form.field('csv')}
        />
      </Card>
      <div className="flex flex-wrap gap-2">
        <Submit>Import</Submit>
        <Button to={`/activities/${activityId}`}>Cancel</Button>
      </div>
    </Form>
  )
}
