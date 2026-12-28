import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type CourseRoleName, courseRoles, enrolByEmail, enrolPeople } from '../../../shared/people.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { type BoundForm, Form, Input, SearchField, Segments, Select, Textarea, toast, useForm } from '../../ui/index.ts'
import { Chip, FormButtons, people } from './parts.tsx'

/** hasStart: the course has a day on which it starts. */
type Props = { courseId: number; roles: CourseRoleName[]; hasStart: boolean; close: () => void }

/** "Enrol users": people who have an account, found by name or by their exact address. */
export function EnrolDialog(props: Props) {
  const [way, setWay] = useState<'search' | 'email'>('search')
  return (
    <div className="flex flex-col gap-6">
      <Segments label="How to choose people" options={{ search: 'Select users', email: 'By email' }} value={way} onChange={setWay} />
      {/* Both stay, so that a look at the other one loses nothing that was chosen or typed. */}
      <div className="flex flex-col gap-6" hidden={way !== 'search'}>
        <Chosen {...props} />
      </div>
      <div hidden={way !== 'email'}>
        <Addresses {...props} />
      </div>
    </div>
  )
}

const enrolled = (count: number) => toast(`${people(count)} enrolled.`, 'success')
const start = (roles: CourseRoleName[]) =>
  ({ role: roles.find((role) => role === 'student') ?? (roles[0] as CourseRoleName), starts_from: 'now', duration: null, unit: 'days' }) as const

type Person = Answer['people']['search'][number]

function Chosen({ courseId, roles, hasStart, close }: Props) {
  const [chosen, setChosen] = useState<Person[]>([])
  const [text, setText] = useState('')
  const wanted = text.trim()
  const found = useQuery(trpc.people.search.queryOptions({ courseId, text: wanted }, { enabled: wanted.length > 1, placeholderData: keepPreviousData }))
  const form = useForm(enrolPeople, trpc.people.enrol.mutationOptions(), {
    values: { people: [] as number[], ...start(roles) },
    input: (values) => ({ courseId, ...values }),
    done: (count) => {
      enrolled(count)
      close()
    },
  })
  const choose = (next: Person[]) => {
    setChosen(next)
    form.set(
      'people',
      next.map((person) => person.id),
    )
  }
  const matches = wanted.length > 1 ? (found.data ?? []).filter((person) => !chosen.some((one) => one.id === person.id)) : []
  return (
    <>
      {/* Outside the form, so that Enter in the search does not enrol anybody. */}
      <div className="flex flex-col gap-3">
        {chosen.length > 0 && (
          <ul aria-label="Chosen people" className="flex flex-wrap gap-2">
            {chosen.map((person) => (
              <li key={person.id} className="flex max-w-full">
                <Chip label={person.name} remove={`Take ${person.name} off the list`} onRemove={() => choose(chosen.filter((one) => one !== person))} />
              </li>
            ))}
          </ul>
        )}
        <SearchField label="Select users" placeholder="Name or email" className="w-full" value={text} onChange={setText} />
        <p className="text-sm text-muted">Type at least two letters. People need an account already.</p>
        <p role="status" className="text-muted empty:hidden">
          {wanted.length > 1 && found.data?.length === 0 && 'No account matches. They may be in this course already, or still have to confirm their email address.'}
          {found.isError && 'The search did not work. Try again.'}
        </p>
        {matches.length > 0 && (
          <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {matches.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center gap-x-3 px-3 py-2 text-start wrap-anywhere hover:bg-sunk-strong"
                  onClick={() => {
                    choose([...chosen, person])
                    setText('')
                  }}
                >
                  <span className="font-medium">{person.name}</span>
                  <span className="text-sm text-muted">{person.email}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Form form={form}>
        <RoleAndTime form={form} roles={roles} hasStart={hasStart} />
        <FormButtons>Enrol users</FormButtons>
      </Form>
    </>
  )
}

function Addresses({ courseId, roles, hasStart }: Props) {
  const [result, setResult] = useState<Answer['people']['enrolByEmail'] | null>(null)
  const form = useForm(enrolByEmail, trpc.people.enrolByEmail.mutationOptions(), {
    values: { emails: '', ...start(roles) },
    input: (values) => ({ courseId, ...values }),
    done: (outcome) => {
      setResult(outcome)
      // The addresses that need a better look stay in the box.
      form.set('emails', outcome.unknown.join('\n'))
      if (outcome.added.length > 0) enrolled(outcome.added.length)
    },
  })
  return (
    <Form form={form}>
      <Textarea
        rows={3}
        label="Email addresses"
        description="One or more, separated by spaces, commas or new lines. Each person needs an account already."
        {...form.field('emails')}
      />
      <div role="status" className="empty:hidden">
        {result && (
          <dl className="flex flex-col gap-3">
            <Outcome label="Added" emails={result.added} />
            <Outcome label="Already in this course" emails={result.already} />
            <Outcome label="No active account, or the address is not confirmed yet" emails={result.unknown} />
          </dl>
        )}
      </div>
      <RoleAndTime form={form} roles={roles} hasStart={hasStart} />
      <FormButtons>Enrol users</FormButtons>
    </Form>
  )
}

const Outcome = ({ label, emails }: { label: string; emails: string[] }) =>
  emails.length > 0 && (
    <div>
      <dt className="font-medium">
        {label} ({emails.length})
      </dt>
      <dd className="wrap-anywhere">{emails.join(', ')}</dd>
    </div>
  )

const RoleAndTime = ({ form, roles, hasStart }: { form: BoundForm; roles: CourseRoleName[]; hasStart: boolean }) => (
  <>
    <Select label="Assign role" options={roles.map((value) => ({ value, label: courseRoles[value] }))} {...form.field('role')} />
    <details>
      <summary className="cursor-pointer text-accent-content">Show more...</summary>
      <div className="mt-4 grid items-start gap-4 sm:grid-cols-3">
        <Select label="Starting from" options={{ now: 'Now', today: 'Today', ...(hasStart && { course: 'Course start' }) }} {...form.field('starts_from')} />
        <Input type="number" min={1} max={3650} label="Enrolment duration" placeholder="Unlimited" {...form.field('duration')} />
        <Select label="Unit" options={{ days: 'Days', weeks: 'Weeks' }} {...form.field('unit')} />
      </div>
    </details>
  </>
)
