import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { type ResetForm, resetForm, resetRun } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  CheckboxGroup,
  DateTimeField,
  Form,
  FormSection,
  Heading,
  Input,
  Modal,
  ModalButtons,
  ModalClose,
  StickyFooter,
  Submit,
  Table,
  useForm,
} from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'

/** Words for what the parts of the program offer. What a plugin offers has only its own label. */
const known: Record<string, { section: string; label: string; description?: string; does: string }> = {
  completion: { section: 'Completion', label: 'Delete completion data', does: 'delete all completion data' },
  grades: { section: 'Gradebook', label: 'Delete all grades', description: 'Grade items and categories stay.', does: 'delete all grades' },
  grade_items: {
    section: 'Gradebook',
    label: 'Delete grade items and categories',
    description: 'Items added by hand go with their grades. The grade item of an activity stays.',
    does: 'delete the grade categories, and the grade items added by hand with their grades',
  },
}
const nothing: ResetForm = { starts_at: null, ends_at: null, events: false, parts: [], types: [], roles: [] }
type Result = Answer['courses']['reset']

export default function ResetCourse() {
  const courseId = useNumber('course')
  const course = useQuery(trpc.courses.resetForm.queryOptions({ courseId }))
  return (
    <CoursePage title="Reset course" about="Empties the course of people and their work, so you can use it again. Sections, activities and teachers stay." query={course}>
      {(course) => <Reset key={courseId} courseId={courseId} {...course} />}
    </CoursePage>
  )
}

function Reset({ courseId, code, title, students, types, parts }: { courseId: number } & Answer['courses']['resetForm']) {
  const [asking, setAsking] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const form = useForm(resetForm, trpc.courses.checkReset.mutationOptions(), {
    values: nothing,
    input: (values) => ({ courseId, ...values }),
    done: () => {
      setResult(null)
      setAsking(true)
    },
  })
  const { values } = form
  const count = (one: string, many: string) => `${students} ${students === 1 ? one : many}`
  const does = [
    ...(values.starts_at || values.ends_at ? ['change the course dates'] : []),
    ...(values.events ? ['delete the course events'] : []),
    ...types.filter((type) => values.types.includes(type.value)).map((type) => `delete all work in: ${type.label}`),
    ...parts.filter((part) => values.parts.includes(part.value)).map((part) => known[part.value]?.does ?? `reset: ${part.label}`),
    ...(values.roles.includes('student') ? [`unenrol ${count('student', 'students')}`] : []),
    ...(values.roles.includes('assistant') ? ['unenrol the assistants'] : []),
  ]

  const others = [...Map.groupBy(parts, (part) => known[part.value]?.section ?? 'Other')].map(([section, parts]) => (
    <FormSection key={section} title={section}>
      {parts.map(({ value, label }) => (
        <Checkbox
          key={value}
          label={known[value]?.label ?? label}
          description={known[value]?.description}
          value={values.parts.includes(value)}
          onChange={(on) => form.set('parts', on ? [...values.parts, value] : values.parts.filter((one) => one !== value))}
        />
      ))}
    </FormSection>
  ))

  return (
    <>
      {result && <Outcome result={result} />}
      <Alert tone="warning" className="mb-4">
        A reset cannot be undone. Make a backup of the course first if you may need the work or the marks.
      </Alert>
      <Form form={form} className="">
        <FormSection title="General" open>
          <DateTimeField label="New course start date" {...form.field('starts_at')} />
          <DateTimeField label="New course end date" {...form.field('ends_at')} />
          <p className="text-sm text-muted">Leave a date empty to keep it. The dates of activities do not move.</p>
          <Checkbox label="Delete course events" {...form.field('events')} />
        </FormSection>
        {others.filter((one) => one.key === 'Completion')}
        <FormSection title="Enrolments">
          <CheckboxGroup
            label="Unenrol users"
            options={{ student: `${students === 1 ? 'Student' : 'Students'} (${count('person', 'people')})`, assistant: 'Assistants' }}
            {...form.field('roles')}
          />
        </FormSection>
        {others.filter((one) => one.key !== 'Completion')}
        {types.length > 0 && (
          <FormSection title="Activities">
            <CheckboxGroup label="Delete people's work in" options={types} {...form.field('types')} />
          </FormSection>
        )}
        <StickyFooter>
          <div className="flex flex-wrap gap-2">
            <Submit variant="danger">Reset course</Submit>
            <Button to={`/courses/${courseId}`}>Cancel</Button>
          </div>
        </StickyFooter>
      </Form>
      <Modal title={`Reset ${title}?`} size="sm" open={asking} onOpenChange={setAsking}>
        <Sure
          courseId={courseId}
          code={code}
          choices={values as ResetForm}
          onDone={(result) => {
            setAsking(false)
            form.reset()
            setResult(result)
            window.scrollTo({ top: 0 })
          }}
        >
          <p>This cannot be undone. It will:</p>
          <ul className="list-disc space-y-1 ps-5">
            {does.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </Sure>
      </Modal>
    </>
  )
}

function Sure({ courseId, code, choices, onDone, children }: { courseId: number; code: string; choices: ResetForm; onDone: (result: Result) => void; children: ReactNode }) {
  const form = useForm(resetRun, trpc.courses.reset.mutationOptions(), {
    values: { choices, confirmation: '' },
    input: (values) => ({ courseId, ...values }),
    done: onDone,
  })
  return (
    <Form form={form} className="space-y-4">
      {children}
      <Input label={`Type ${code} to confirm`} autoComplete="off" {...form.field('confirmation')} />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit variant="danger">Reset course</Submit>
      </ModalButtons>
    </Form>
  )
}

const Outcome = ({ result }: { result: Result }) => (
  <div className="mb-6" role="status">
    <Heading className="mb-3">Result</Heading>
    <Table
      label="Result of the reset"
      head={
        <>
          <th scope="col">Item</th>
          <th scope="col">Status</th>
        </>
      }
    >
      {result.map(({ label, done }) => (
        <tr key={label}>
          <th scope="row">{label}</th>
          <td>
            {done ? <Badge tone="success">OK</Badge> : <Badge tone="danger">Error</Badge>}
            {!done && ' Nothing was changed here. The server log has the reason.'}
          </td>
        </tr>
      ))}
    </Table>
  </div>
)
