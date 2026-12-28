import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { useNavigate } from 'react-router'
import { courseForm } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Form, FormSection, Input, StickyFooter, Submit, toast, useForm } from '../../ui/index.ts'
import { CourseFields } from './fields.tsx'
import { CoursePage } from './parts.tsx'

export default function CourseSettings() {
  const courseId = useNumber('course')
  const course = useQuery(trpc.courses.form.queryOptions({ courseId }))
  return (
    <CoursePage title="Edit course settings" crumb="Settings" query={course}>
      {(known) => <Settings key={courseId} courseId={courseId} known={known} />}
    </CoursePage>
  )
}

function Settings({ courseId, known }: { courseId: number; known: Answer['courses']['form'] }) {
  const navigate = useNavigate()
  const next = useRef('')
  const form = useForm(courseForm, trpc.courses.save.mutationOptions(), {
    values: known.values,
    input: (values) => ({ courseId, ...values }),
    saved: 'Course saved.',
    done: () => navigate(next.current),
  })
  const removeCover = useMutation(trpc.courses.removeCover.mutationOptions({ ...told, onSuccess: () => toast('Cover image removed.') }))
  const remove = useMutation(trpc.courses.delete.mutationOptions({ ...told, onSuccess: () => navigate('/courses') }))

  return (
    <Form form={form} className="">
      <CourseFields form={form} categories={known.categories} siteMb={known.siteMb} known={known} onRemoveCover={() => removeCover.mutate({ courseId })} />
      <FormSection title="Joining with a key">
        <Joining courseId={courseId} joining={known.joining} />
      </FormSection>
      {known.canDelete && (
        <FormSection title="Delete course">
          <p>Nobody can open a deleted course. Work and marks are kept, and a site manager can restore it from the course list.</p>
          <div>
            <Button variant="danger" busy={remove.isPending} confirm={`Delete ${known.title}? A site manager can restore it later.`} onClick={() => remove.mutate({ courseId })}>
              Delete course
            </Button>
          </div>
        </FormSection>
      )}
      <StickyFooter>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            busy={form.busy}
            onClick={() => {
              next.current = '/courses'
              form.submit()
            }}
          >
            Save and return
          </Button>
          {/* What Enter presses, too. */}
          <Submit
            onClick={() => {
              next.current = `/courses/${courseId}`
            }}
          >
            Save and display
          </Submit>
          <Button to={`/courses/${courseId}`}>Cancel</Button>
        </div>
      </StickyFooter>
    </Form>
  )
}

function Joining({ courseId, joining }: { courseId: number; joining: Answer['courses']['form']['joining'] }) {
  const open = useMutation(trpc.courses.openJoining.mutationOptions({ ...told, onSuccess: () => toast('People can now join with the new key.', 'success') }))
  const close = useMutation(trpc.courses.closeJoining.mutationOptions({ ...told, onSuccess: () => toast('Nobody can join with a key now.') }))
  if (!joining) {
    return (
      <>
        <p>Off. Only teachers and site managers can add people.</p>
        <div>
          <Button busy={open.isPending} onClick={() => open.mutate({ courseId })}>
            Turn on and make a key
          </Button>
        </div>
      </>
    )
  }
  return (
    <>
      <p>Anyone signed in who has this key can join as a student while the course is shown.</p>
      <Copyable label="Course key" value={joining.key ?? ''} />
      <Copyable label="Page where students type the key" value={joining.page} />
      <div className="flex flex-wrap gap-3">
        <Button busy={open.isPending} confirm="Make a new key? The old one stops working at once." onClick={() => open.mutate({ courseId })}>
          Make a new key
        </Button>
        <Button busy={close.isPending} onClick={() => close.mutate({ courseId })}>
          Turn off
        </Button>
      </div>
    </>
  )
}

function Copyable({ label, value }: { label: string; value: string }) {
  const copy = () =>
    // Not there on an address without https.
    Promise.resolve(navigator.clipboard?.writeText(value) ?? Promise.reject()).then(
      () => toast('Copied.', 'success'),
      () => toast('This browser did not let us copy it. Select the text and copy it yourself.', 'danger'),
    )
  return (
    <div className="flex items-end gap-2">
      <Input label={label} readOnly value={value} className="min-w-0 flex-1" />
      <Button icon="document-duplicate" aria-label={`Copy: ${label}`} title="Copy" onClick={copy} />
    </div>
  )
}
