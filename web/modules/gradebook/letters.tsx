import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { lettersForm } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Checkbox, Form, Input, Load, PageHeader, Submit, Table, toast, useForm } from '../../ui/index.ts'
import { StaffPage, type StaffProps, siteCrumbs } from './parts.tsx'

/** Which letter goes with which percentage: for one course, or for the site. */
export default function LettersPage() {
  return useParams().course === undefined ? <SiteLetters /> : <StaffPage heading="Grade letters" manages page={Letters} />
}

function SiteLetters() {
  const letters = useQuery(trpc.gradebook.letters.queryOptions({ courseId: null }))
  return (
    <Load query={letters} whole>
      {(letters) => (
        <>
          <PageHeader title="Grade letters" breadcrumbs={siteCrumbs('Grade letters')}>
            Courses use these letters unless they set their own.
          </PageHeader>
          <LettersForm courseId={null} letters={letters} />
        </>
      )}
    </Load>
  )
}

function Letters({ courseId }: StaffProps) {
  const letters = useQuery(trpc.gradebook.letters.queryOptions({ courseId }))
  return <Load query={letters}>{(letters) => <LettersForm courseId={courseId} letters={letters} />}</Load>
}

function LettersForm({ courseId, letters }: { courseId: number | null; letters: Answer['gradebook']['letters'] }) {
  const form = useForm(lettersForm, trpc.gradebook.saveLetters.mutationOptions(), {
    values: letters,
    input: (form) => ({ courseId, form }),
    done: (_, { own }) => toast(own ? 'Grade letters saved.' : 'This course uses the site letters.', 'success'),
  })
  const { own, rows } = form.values
  const change = (rows: typeof letters.rows) => form.set('rows', rows)
  return (
    <Form form={form} className="max-w-2xl space-y-4">
      {courseId !== null && <Checkbox label="Use different letters in this course" {...form.field('own')} />}
      <Table
        label="Grade letters"
        head={
          <>
            <th scope="col">Letter</th>
            <th scope="col">From (%)</th>
            {own && (
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </>
        }
      >
        {rows.map((row, index) =>
          own ? (
            <tr key={index} className="align-top">
              <td>
                <Input label={`Letter ${index + 1}`} hideLabel maxLength={20} inputClass="max-w-32" {...form.field(`rows.${index}.letter`)} />
              </td>
              <td>
                <Input label={`Lowest percentage for letter ${index + 1}`} hideLabel type="number" step="any" inputClass="max-w-32" {...form.field(`rows.${index}.lower`)} />
              </td>
              <td>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label={`Remove ${row.letter || index + 1}`}
                  onClick={() => change(rows.filter((_, other) => other !== index))}
                />
              </td>
            </tr>
          ) : (
            <tr key={row.letter}>
              <th scope="row">{row.letter}</th>
              <td className="tabular-nums">{row.lower}</td>
            </tr>
          ),
        )}
      </Table>
      <div className="flex flex-wrap justify-between gap-2">
        {own && (
          <Button icon="plus" onClick={() => change([...rows, { letter: '', lower: null }])}>
            Add a letter
          </Button>
        )}
        <Submit>Save changes</Submit>
      </div>
    </Form>
  )
}
