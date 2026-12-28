import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { entryColumns, importFields, mostRows } from '../../../shared/knowledge.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, Card, FileField, Form, Heading, Submit, toast, useForm } from '../../ui/index.ts'

/** The entries as a spreadsheet, out and in, for teachers. */
export default function ImportPage() {
  const activityId = useNumber('activity')
  // Nothing of it is shown. It says who may be here: whoever looks after the categories.
  const query = useQuery(trpc.knowledge.glossary.categories.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={query} heading="Import and export">
      {() => (
        <div className="space-y-6">
          <Card className="space-y-4">
            <Heading level={3}>Export</Heading>
            <p>All approved entries with their keywords and categories. Files, comments and authors are not in it.</p>
            <Button icon="arrow-down-tray" href={`/activities/${activityId}/glossary/export`}>
              Export to CSV
            </Button>
          </Card>
          <Card>
            <ImportForm activityId={activityId} />
          </Card>
        </div>
      )}
    </ActivityPage>
  )
}

function ImportForm({ activityId }: { activityId: number }) {
  const navigate = useNavigate()
  const form = useForm(importFields, trpc.knowledge.glossary.importEntries.mutationOptions(), {
    values: { csv: null },
    input: (values) => ({ activityId, ...values }),
    done: ({ added, skipped }) => {
      const first = added === 0 ? 'No entry added.' : added === 1 ? 'One entry added.' : `${added} entries added.`
      const second = skipped === 0 ? '' : skipped === 1 ? ' One was already in the glossary.' : ` ${skipped} were already in the glossary.`
      toast(first + second, 'success')
      navigate(`/activities/${activityId}`)
    },
  })
  return (
    <Form form={form} className="space-y-4">
      <Heading level={3}>Import</Heading>
      <p>
        Use a CSV file with these column names in the first row: {entryColumns.join(', ')}. Only the first two are needed. Put | between several keywords or categories, and yes or
        no in the last three.
      </p>
      <p>Each row becomes an entry in your name, approved at once. New categories are made. If a row has a mistake, nothing is imported.</p>
      {/* What is wrong with the rows comes as one line for each. */}
      <FileField
        className="[&_.text-error]:whitespace-pre-line"
        label="CSV file"
        required
        accept=".csv,text/csv"
        description={`Up to 2 MB and ${mostRows} rows.`}
        {...form.field('csv')}
      />
      <Submit>Import</Submit>
    </Form>
  )
}
