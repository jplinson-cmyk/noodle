import { useState } from 'react'
import { z } from 'zod'
import { importMap } from '../../../shared/gradebook.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Checkbox, FileField, Form, Heading, Submit, Table, useForm } from '../../ui/index.ts'
import { StaffPage, type StaffProps } from './parts.tsx'

type Read = Answer['gradebook']['readImport'] & { file: string }
type Result = Answer['gradebook']['saveImport']

export default () => <StaffPage heading="Import" manages page={Import} />

const many = (count: number, one: string, more: string) => (count === 0 ? '' : ` ${count === 1 ? one : `${count} ${more}`}`)

/** Grades from a spreadsheet: first the file, then what each column holds. */
function Import({ courseId }: StaffProps) {
  const [read, setRead] = useState<Read | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  return (
    <>
      {result && (
        <Alert tone="success">
          {many(result.saved, '1 grade imported.', 'grades imported.') || 'No grade changed.'}
          {many(result.locked, '1 locked grade was left as it is.', 'locked grades were left as they are.')}
          {many(result.overridden, '1 grade typed in the gradebook was kept.', 'grades typed in the gradebook were kept.')}
        </Alert>
      )}
      {read ? (
        <MapColumns
          courseId={courseId}
          read={read}
          onCancel={() => setRead(null)}
          onDone={(result) => {
            setRead(null)
            setResult(result)
          }}
        />
      ) : (
        <ChooseFile
          courseId={courseId}
          onRead={(read) => {
            setResult(null)
            setRead(read)
          }}
        />
      )}
    </>
  )
}

const fileForm = z.object({
  file: z
    .string()
    .nullable()
    .refine((file) => file !== null, 'Choose a file.'),
})

function ChooseFile({ courseId, onRead }: { courseId: number; onRead: (read: Read) => void }) {
  const form = useForm(fileForm, trpc.gradebook.readImport.mutationOptions(), {
    values: { file: null },
    input: ({ file }) => ({ courseId, file: file ?? '' }),
    done: (answer, { file }) => onRead({ ...answer, file: file ?? '' }),
  })
  return (
    <Form form={form} className="max-w-2xl space-y-4">
      <p className="text-muted">
        Use a CSV file with one row for each student: a column with the email address, and one for each grade item. A file from the export page works as it is.
      </p>
      <FileField label="File" required accept=".csv,.txt" maxMb={2} description="CSV or tab-separated text, up to 2 MB." {...form.field('file')} />
      <Submit>Continue</Submit>
    </Form>
  )
}

const mapForm = z.object({ map: importMap, replace: z.boolean() })
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}...` : text)

function MapColumns({ courseId, read, onCancel, onDone }: { courseId: number; read: Read; onCancel: () => void; onDone: (result: Result) => void }) {
  const { head, preview, count, items, file } = read
  const form = useForm(mapForm, trpc.gradebook.saveImport.mutationOptions(), {
    values: { map: read.map, replace: false },
    input: (values) => ({ courseId, file, ...values }),
    done: onDone,
  })
  // A column is its place in the file: names can be empty, or there twice.
  const columns = head.map((name, index) => ({ index, name: name || `Column ${index + 1}` }))
  return (
    <Form form={form} className="space-y-4">
      <Heading level={3}>What does each column hold?</Heading>
      {form.errors.file && (
        <Alert tone="danger" role="alert">
          Nothing was imported.
          {/* .text-error: the form then knows that this error is on the page. */}
          <p className="mt-1 whitespace-pre-line text-error">{form.errors.file}</p>
        </Alert>
      )}
      <Table
        label="Columns of the file, with the first rows"
        head={columns.map(({ index, name }) => (
          <th key={index} scope="col" className="min-w-48">
            {name}
          </th>
        ))}
      >
        <tr>
          {columns.map(({ index, name }) => {
            const { value, onChange } = form.field(`map.${index}`)
            return (
              <td key={index}>
                <select aria-label={`What ${name} holds`} className="control h-9 ps-2 text-sm" value={value} onChange={(event) => onChange?.(event.target.value)}>
                  <option value="">Leave out</option>
                  <option value="email">Email address</option>
                  <option value="new">A new grade item</option>
                  <optgroup label="Grades">
                    {items
                      .filter((item) => item.takesPoints)
                      .map((item) => (
                        <option key={item.id} value={`item-${item.id}`}>
                          {item.title}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Feedback">
                    {items.map((item) => (
                      <option key={item.id} value={`feedback-${item.id}`}>
                        {item.title} feedback
                      </option>
                    ))}
                  </optgroup>
                </select>
              </td>
            )
          })}
        </tr>
        {preview.map((row, line) => (
          <tr key={line}>
            {columns.map(({ index }) => (
              <td key={index} className="text-muted">
                {short(row[index] ?? '')}
              </td>
            ))}
          </tr>
        ))}
      </Table>
      <p className="text-sm text-muted">
        {count === 1 ? '1 student in the file.' : `${count} students in the file.`} Empty cells change nothing. Imported grades replace what the activity gave. A new grade item
        takes the name of its column. A number in brackets, as in "Oral test (20)", is its maximum.
      </p>
      <Checkbox label="Also replace grades that were typed in the gradebook" description="When this is off, an overridden grade stays as it is." {...form.field('replace')} />
      <div className="flex flex-wrap gap-2">
        <Submit>Import grades</Submit>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </Form>
  )
}
