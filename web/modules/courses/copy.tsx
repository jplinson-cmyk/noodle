import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { type CopyStatus, copyForm } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Badge, Button, Checkbox, DateTimeField, Form, FormSection, Input, Select, StickyFooter, Submit, Table, TextLink, Time, toast, useForm } from '../../ui/index.ts'
import { CoursePage, YesNo } from './parts.tsx'

const waits = (status: CopyStatus) => status === 'queued' || status === 'running'

export default function CopyCourse() {
  const courseId = useNumber('course')
  const start = useQuery(trpc.courses.copyForm.queryOptions({ courseId }))
  /** The copy to open as soon as it is ready. */
  const [viewing, setViewing] = useState<number | null>(null)
  return (
    <CoursePage title="Copy course" about="Makes a new course with the same sections, activities, files, groups and settings." query={start}>
      {(start) => (
        <>
          <NewCopy key={courseId} courseId={courseId} start={start} onView={setViewing} />
          <Copies courseId={courseId} viewing={viewing} onView={setViewing} />
        </>
      )}
    </CoursePage>
  )
}

function NewCopy({ courseId, start: { values, categories }, onView }: { courseId: number; start: Answer['courses']['copyForm']; onView: (id: number) => void }) {
  const navigate = useNavigate()
  const views = useRef(false)
  const form = useForm(copyForm, trpc.courses.copy.mutationOptions(), {
    values,
    input: (values) => ({ courseId, ...values }),
    saved: 'The copy is being made. You get a notification when it is ready.',
    done: ({ id }) => (views.current ? onView(id) : navigate(`/courses/${courseId}`)),
  })
  return (
    <Form form={form} className="">
      <FormSection title="General" open>
        <Input label="Course full name" required maxLength={200} {...form.field('title')} />
        <Input label="Course short name" description="Every course needs its own." required maxLength={50} {...form.field('code')} />
        <Select label="Course category" required options={categories} {...form.field('category_id')} />
        <YesNo label="Course visibility" words={['Show', 'Hide']} {...form.field('is_published')} />
        <DateTimeField label="Course start date" {...form.field('starts_at')} />
        <DateTimeField label="Course end date" {...form.field('ends_at')} />
        <Checkbox disabled label="Keep user data" description="Student work is never copied." />
      </FormSection>
      <Alert className="my-4">
        Student work, marks, posts and enrolments are never copied. You become a teacher of the new course. The dates of its activities stay as they are here, so check them.
      </Alert>
      <StickyFooter>
        <div className="flex flex-wrap gap-2">
          <Submit
            onClick={() => {
              views.current = false
            }}
          >
            Copy and return
          </Submit>
          <Button
            busy={form.busy}
            onClick={() => {
              views.current = true
              form.submit()
            }}
          >
            Copy and view
          </Button>
          <Button to={`/courses/${courseId}`}>Cancel</Button>
        </div>
      </StickyFooter>
    </Form>
  )
}

function Copies({ courseId, viewing, onView }: { courseId: number; viewing: number | null; onView: (id: null) => void }) {
  const navigate = useNavigate()
  const { data: copies = [] } = useQuery(
    trpc.courses.copies.queryOptions({ courseId }, { refetchInterval: (query) => (query.state.data?.some((copy) => waits(copy.status)) ? 5000 : false) }),
  )
  const awaited = copies.find((copy) => copy.id === viewing)
  const [ready, failed] = [awaited?.course_id, awaited?.status === 'failed']
  useEffect(() => {
    if (ready) navigate(`/courses/${ready}`)
    else if (failed) {
      onView(null)
      toast('The copy could not be made.', 'danger')
    }
  }, [ready, failed, navigate, onView])
  if (copies.length === 0) return null

  return (
    <section className="mt-8" aria-labelledby="copy-progress">
      <h2 id="copy-progress" className="mb-3 text-xl/6 font-bold">
        Copy progress
      </h2>
      {viewing !== null && (
        <p className="mb-3" role="status">
          The new course opens here as soon as it is ready. You can also leave this page.
        </p>
      )}
      <Table
        label="Copies of this course"
        head={
          <>
            <th scope="col">Copy</th>
            <th scope="col">Asked by</th>
            <th scope="col">Asked on</th>
            <th scope="col">Status</th>
          </>
        }
      >
        {copies.map(({ id, title, course_id, by, created_at, status, leftOut, hidden }) => (
          <tr key={id}>
            <th scope="row">{course_id ? <TextLink to={`/courses/${course_id}`}>{title}</TextLink> : title}</th>
            <td>{by}</td>
            <td>
              <Time value={created_at} />
            </td>
            <td>
              {status === 'queued' && <Badge>Queued</Badge>}
              {status === 'running' && <Badge>In progress</Badge>}
              {status === 'complete' && <Badge tone="success">Complete</Badge>}
              {status === 'failed' && (
                <>
                  <Badge tone="danger">Failed</Badge>
                  <p className="mt-1 text-sm">Nothing was copied. Is the short name still free? Then try again.</p>
                </>
              )}
              {leftOut.length > 0 && <p className="mt-1 text-sm">Left out, because their add-on is not here: {leftOut.join(', ')}</p>}
              {hidden.length > 0 && <p className="mt-1 text-sm">Hidden until you check them: {hidden.join(', ')}</p>}
            </td>
          </tr>
        ))}
      </Table>
    </section>
  )
}
