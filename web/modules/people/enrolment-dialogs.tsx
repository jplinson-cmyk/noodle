import { useMutation, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { enrolmentForm, manyEnrolmentsForm } from '../../../shared/people.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Checkbox, CheckboxGroup, DateTimeField, Form, Load, ModalClose, Select, Submit, Textarea, Time, toast, useForm } from '../../ui/index.ts'
import { FormButtons, people, tellSkipped } from './parts.tsx'

/** id: of the enrolment. */
type OfOne = { courseId: number; id: number; close: () => void }
type OfMany = { courseId: number; ids: number[]; close: () => void }

/* One person */

export function EditEnrolment({ courseId, id, title, close, removed }: OfOne & { title: string; removed: () => void }) {
  const end = useMutation(
    trpc.people.end.mutationOptions({
      ...told,
      onSuccess: ({ name }) => {
        toast(`${name} was removed. Their work and marks are kept.`)
        removed()
        close()
      },
    }),
  )
  // After every change the screen asks for everything again, and by then this enrolment is gone.
  const query = useQuery(trpc.people.enrolment.queryOptions({ courseId, id }, { enabled: end.isIdle }))
  return (
    <Load query={query}>
      {(enrolment) => <Enrolment courseId={courseId} id={id} title={title} close={close} enrolment={enrolment} ending={end.isPending} end={() => end.mutate({ courseId, id })} />}
    </Load>
  )
}

function Enrolment({
  courseId,
  id,
  title,
  close,
  enrolment: { name, fixed, method, enrolledAt, enrolledBy, status, starts_at, ends_at },
  ending,
  end,
}: OfOne & { title: string; enrolment: Answer['people']['enrolment']; ending: boolean; end: () => void }) {
  const form = useForm(enrolmentForm, trpc.people.saveEnrolment.mutationOptions(), {
    values: { status, starts_at, ends_at },
    input: (values) => ({ courseId, id, form: values }),
    done: close,
    saved: 'Enrolment saved.',
  })
  return (
    <Form form={form}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted">Enrolment method</dt>
        <dd className="wrap-anywhere">{method}</dd>
        <dt className="text-muted">Enrolled on</dt>
        <dd>
          <Time value={enrolledAt} />
        </dd>
        <dt className="text-muted">Enrolled by</dt>
        <dd className="wrap-anywhere">{enrolledBy ?? 'Not recorded'}</dd>
      </dl>
      {fixed ? (
        <p className="text-muted">{fixed}</p>
      ) : (
        <>
          <Select label="Status" options={{ active: 'Active', suspended: 'Suspended' }} {...form.field('status')} />
          <Starts {...form.field('starts_at')} />
          <Ends {...form.field('ends_at')} />
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              variant="danger"
              busy={ending}
              confirm={`Unenrol ${name} from ${title}?\n\nThey lose access to the course and leave its groups. Their work and marks are kept. To keep somebody from enrolling again with a key, suspend them instead.`}
              onClick={end}
            >
              Unenrol
            </Button>
            <div className="flex flex-wrap gap-2">
              <ModalClose>
                <Button>Cancel</Button>
              </ModalClose>
              <Submit>Save changes</Submit>
            </div>
          </div>
        </>
      )}
    </Form>
  )
}

const Starts = (field: object) => <DateTimeField label="Enrolment starts" description="Empty means at once." {...field} />
const Ends = (field: object) => <DateTimeField label="Enrolment ends" description="Empty means never." {...field} />

export function PersonGroups(props: OfOne) {
  const query = useQuery(trpc.people.groups.queryOptions({ courseId: props.courseId, id: props.id }))
  return <Load query={query}>{(data) => <Groups {...props} {...data} />}</Load>
}

const groupsForm = z.object({ groups: z.array(z.number()) })

function Groups({ courseId, id, close, groups, member }: OfOne & Answer['people']['groups']) {
  const form = useForm(groupsForm, trpc.people.saveGroups.mutationOptions(), {
    values: { groups: member },
    input: (values) => ({ courseId, id, ...values }),
    done: close,
    saved: 'Groups saved.',
  })
  return (
    <Form form={form}>
      <CheckboxGroup label="Groups" options={groups.map((group) => ({ value: group.id, label: group.name }))} {...form.field('groups')} />
      <FormButtons />
    </Form>
  )
}

/* The ticked people */

export function EditEnrolments({ courseId, ids, close }: OfMany) {
  const form = useForm(manyEnrolmentsForm, trpc.people.changeMany.mutationOptions(), {
    values: { status: '', change_starts: false, starts_at: null, change_ends: false, ends_at: null },
    input: (values) => ({ courseId, ids, form: values }),
    done: ({ done, skipped }) => {
      toast(`Enrolments saved: ${done}.`, 'success')
      tellSkipped(skipped)
      close()
    },
  })
  return (
    <Form form={form}>
      <p className="text-muted">What you do not change here stays as it is for each person.</p>
      <Select label="Status" options={{ '': 'Keep as it is', active: 'Active', suspended: 'Suspended' }} {...form.field('status')} />
      <Checkbox label="Change when the enrolments start" {...form.field('change_starts')} />
      {form.values.change_starts && <Starts {...form.field('starts_at')} />}
      <Checkbox label="Change when the enrolments end" {...form.field('change_ends')} />
      {form.values.change_ends && <Ends {...form.field('ends_at')} />}
      <FormButtons />
    </Form>
  )
}

const messageForm = z.object({ text: z.string().trim().min(1, 'Write a message.').max(4000, 'Write at most 4000 characters.') })

export function SendMessage({ courseId, ids, close }: OfMany) {
  const form = useForm(messageForm, trpc.people.message.mutationOptions(), {
    values: { text: '' },
    input: (values) => ({ courseId, ids, ...values }),
    done: (count) => {
      toast(`Message sent to ${people(count)}.`, 'success')
      close()
    },
  })
  return (
    <Form form={form}>
      <Textarea rows={6} required maxLength={4000} label="Message" description="Plain text. They see it in Noodle, and get an email if they allow that." {...form.field('text')} />
      <FormButtons>Send</FormButtons>
    </Form>
  )
}
