import { useMutation, useQuery } from '@tanstack/react-query'
import { giveRoleForm } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { usePerson } from '../../app/start.ts'
import { Badge, Button, Card, Form, Heading, Input, Load, PageHeader, Select, Submit, TextLink, toast, useForm } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

type Person = Answer['directory']['roles']['staff']['admin'][number]

export default function Administrators() {
  const staff = useQuery(trpc.directory.roles.staff.queryOptions())
  return (
    <Load query={staff} whole>
      {({ admin, manager }) => (
        <>
          <PageHeader title="Site administrators" breadcrumbs={crumbs('Users', { label: 'Site administrators' })}>
            Administrators control the whole site. Managers run every course and add members.
          </PageHeader>
          <div className="flex flex-col gap-6">
            <Staff title="Administrators" people={admin} />
            <Staff title="Managers" people={manager} />
            <Give />
          </div>
        </>
      )}
    </Load>
  )
}

function Staff({ title, people }: { title: string; people: Person[] }) {
  const { id: me } = usePerson()
  const take = useMutation(trpc.directory.roles.take.mutationOptions({ ...told, onSuccess: () => toast('Role changed.', 'success') }))
  return (
    <Card>
      <Heading className="mb-3 text-lg">
        {title} ({people.length})
      </Heading>
      {people.length === 0 ? (
        <p className="py-2 text-muted">Nobody yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {people.map(({ id, name, email, suspended, twoStep }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <TextLink to={`/admin/users/${id}`}>{name}</TextLink>
                  {suspended && <Badge tone="danger">Suspended</Badge>}
                  {!twoStep && <Badge tone="warning">No two-step sign-in</Badge>}
                </span>
                <span className="block text-sm wrap-anywhere text-muted">{email}</span>
              </span>
              {id !== me && (
                <Button size="sm" aria-label={`Remove ${name}`} confirm={`Make ${name} an ordinary member?`} busy={take.isPending} onClick={() => take.mutate({ userId: id })}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Give() {
  const form = useForm(giveRoleForm, trpc.directory.roles.give.mutationOptions(), {
    values: { email: '', role: 'manager' },
    saved: 'Role changed.',
    done() {
      form.reset()
    },
  })
  return (
    <Card>
      <Heading className="mb-3 text-lg">Give someone a site role</Heading>
      <Form form={form} className="grid items-start gap-4 sm:grid-cols-[2fr_1fr_auto]">
        <Input label="Email address of an existing user" type="email" required autoComplete="off" {...form.field('email')} />
        <Select label="Role" options={{ admin: 'Administrator', manager: 'Manager' }} {...form.field('role')} />
        <Submit className="sm:mt-7">Add</Submit>
      </Form>
    </Card>
  )
}
