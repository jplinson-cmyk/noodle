import { useQuery } from '@tanstack/react-query'
import { cohortForm, courseRoles, guestForm, type MethodKey, selfForm } from '../../../shared/people.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Checkbox, DateTimeField, Form, Input, Load, Select, Switch, Textarea, useForm } from '../../ui/index.ts'
import { FormButtons } from './parts.tsx'

type Lists = Pick<Answer['people']['methods'], 'cohorts' | 'groups' | 'roles'>
type Given = Answer['people']['method']
type Own = { courseId: number; close: () => void }
const saved = 'Enrolment method saved.'

/** methodKey: null for a new cohort. */
export function MethodForm({ methodKey, ...rest }: Own & Lists & { methodKey: MethodKey | null }) {
  return methodKey === null ? <Cohort {...rest} id={null} /> : <Existing {...rest} methodKey={methodKey} />
}

function Existing({ methodKey, courseId, close, ...lists }: Own & Lists & { methodKey: MethodKey }) {
  const query = useQuery(trpc.people.method.queryOptions({ courseId, key: methodKey }))
  return (
    <Load query={query}>
      {(given) =>
        given.type === 'self' ? (
          <Self courseId={courseId} close={close} given={given} />
        ) : given.type === 'guest' ? (
          <Guest courseId={courseId} close={close} given={given} />
        ) : (
          <Cohort courseId={courseId} close={close} {...lists} id={Number(methodKey)} given={given} />
        )
      }
    </Load>
  )
}

const Name = (field: object) => <Input label="Custom instance name" maxLength={150} {...field} />

function Self({ courseId, close, given }: Own & { given: Extract<Given, { type: 'self' }> }) {
  const form = useForm(selfForm, trpc.people.saveSelf.mutationOptions(), { values: given, input: (values) => ({ courseId, form: values }), done: close, saved })
  const { field, values } = form
  return (
    <Form form={form}>
      <Name {...field('name')} />
      {given.mayChange && <Switch label="Enable existing enrolments" description="When off, people who joined themselves cannot open the course." {...field('enabled')} />}
      <Switch
        label="Allow new enrolments"
        {...field('allow_new')}
        onChange={(on: boolean) => {
          form.set('allow_new', on)
          // Or people could join and then not open the course.
          if (on && given.mayChange) form.set('enabled', true)
        }}
      />
      <Input type="password" label="Enrolment key" description="Capitals and small letters count as the same." autoComplete="off" maxLength={100} {...field('key')} />
      <Checkbox label="Let people join without a key" description="Only used when the key is empty. Anyone with an account can then join." {...field('keyless')} />
      <Switch label="Use group enrolment keys" description="The key of a group lets people in and puts them in that group." {...field('group_keys')} />
      <Input type="number" min={1} max={3650} label="Enrolment duration in days" placeholder="Unlimited" inputClass="max-w-40" {...field('duration_days')} />
      <Select label="Notify before enrolment expires" options={{ no: 'No', teachers: 'Teachers', both: 'Teachers and the enrolled person' }} {...field('notify')} />
      {values.notify !== 'no' && <Input type="number" min={1} max={365} label="Days before the end" inputClass="max-w-40" {...field('notify_days')} />}
      <DateTimeField label="Enrolment start date" description="People can join from this moment. Empty means at once." {...field('opens_at')} />
      <DateTimeField label="Enrolment end date" description="People can join until this moment. Empty means always." {...field('closes_at')} />
      <Input type="number" min={0} max={100_000} label="Max enrolled users" description="0 means no limit." inputClass="max-w-40" {...field('max_people')} />
      <Switch label="Send course welcome message" description="Goes out when somebody joins." {...field('welcome')} />
      {values.welcome && (
        <Textarea
          maxLength={5000}
          label="Custom welcome message"
          description="Leave this empty for a standard message. Write {name} for the person and {course} for the course."
          {...field('welcome_text')}
        />
      )}
      <FormButtons />
    </Form>
  )
}

function Guest({ courseId, close, given }: Own & { given: Extract<Given, { type: 'guest' }> }) {
  const form = useForm(guestForm, trpc.people.saveGuest.mutationOptions(), { values: given, input: (values) => ({ courseId, form: values }), done: close, saved })
  return (
    <Form form={form}>
      <Name {...form.field('name')} />
      <Switch
        label="Allow guest access"
        description="Guests have an account on this site. They can read the course, but not post, hand in work or take quizzes."
        {...form.field('enabled')}
      />
      <Input type="password" label="Password" description="Empty means no password." autoComplete="off" maxLength={100} {...form.field('password')} />
      <FormButtons />
    </Form>
  )
}

function Cohort({ courseId, close, id, given, cohorts, groups, roles }: Own & Lists & { id: number | null; given?: Extract<Given, { type: 'cohort' }> }) {
  const form = useForm(cohortForm, trpc.people.saveCohort.mutationOptions(), {
    values: given ?? { name: '', enabled: true, cohort_id: null, role: 'student', group_id: null },
    input: (values) => ({ courseId, id, form: values }),
    done: close,
    saved,
  })
  const named = (rows: { id: number; name: string }[]) => rows.map((row) => ({ value: row.id, label: row.name }))
  return (
    <Form form={form}>
      <Name {...form.field('name')} />
      {given && <Switch label="Enable existing enrolments" {...form.field('enabled')} />}
      <Select label="Cohort" required empty="Choose..." options={named(cohorts)} {...form.field('cohort_id')} />
      <Select
        label="Assign role"
        description="A new role counts for people who come in later."
        options={roles.map((value) => ({ value, label: courseRoles[value] }))}
        {...form.field('role')}
      />
      <Select label="Add to group" empty="None" options={named(groups)} {...form.field('group_id')} />
      <FormButtons />
    </Form>
  )
}
