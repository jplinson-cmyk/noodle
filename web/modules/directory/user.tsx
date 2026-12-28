import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router'
import { detailsForm } from '../../../shared/accounts.ts'
import { roleForm, siteRoles, userForm } from '../../../shared/directory.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, Card, Form, Heading, Input, Load, PageHeader, Select, Submit, TextLink, Time, toast, useForm } from '../../ui/index.ts'
import { ExtraFields } from '../accounts/parts.tsx'
import { AccountState, crumbs, EraseModal, KeptInBackups, useAccountActions } from './parts.tsx'

type Person = Extract<Answer['directory']['users']['get'], { erased: false }>

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card>
    <Heading className="mb-4 text-lg">{title}</Heading>
    {children}
  </Card>
)

export default function User() {
  const userId = useNumber('user')
  const person = useQuery(trpc.directory.users.get.queryOptions({ userId }))
  return (
    <Load query={person} whole>
      {(person) => (
        <>
          <PageHeader title={person.name} breadcrumbs={crumbs('Users', { label: 'Browse list of users', to: '/admin/users' }, { label: person.name })}>
            <div className="flex flex-wrap items-center gap-2">
              {person.erased ? (
                <Badge tone="danger">Erased</Badge>
              ) : (
                <>
                  <Badge>{siteRoles[person.site_role]}</Badge>
                  <AccountState state={person.suspended_at ? 'suspended' : person.verified ? 'active' : 'invited'} />
                </>
              )}
            </div>
          </PageHeader>
          <div className="max-w-xl space-y-6">
            {person.erased ? (
              <Card>
                <p className="mb-2">This person’s details were erased. Their work, marks and posts are kept.</p>
                <KeptInBackups />
              </Card>
            ) : (
              <Account key={person.id} person={person} />
            )}
          </div>
        </>
      )}
    </Load>
  )
}

function Account({ person }: { person: Person }) {
  const { may, cohorts } = person
  return (
    <>
      <Part title="Details">
        {may.update ? (
          <Details person={person} />
        ) : (
          <dl className="space-y-3">
            <div>
              <dt className="text-sm text-muted">Name</dt>
              <dd className="wrap-anywhere">{person.name}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">Email</dt>
              <dd className="wrap-anywhere">{person.email}</dd>
            </div>
          </dl>
        )}
      </Part>
      {may.update && person.fields.length > 0 && (
        <Part title="Other fields">
          <OtherFields person={person} />
        </Part>
      )}
      <Part title="Cohorts">
        {cohorts.length === 0 ? (
          <p className="text-muted">Not in any cohort.</p>
        ) : (
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {cohorts.map(({ id, name }) => (
              <li key={id}>
                <TextLink to={`/admin/cohorts/${id}`}>{name}</TextLink>
              </li>
            ))}
          </ul>
        )}
      </Part>
      {may.resetSignIn && <SignIn person={person} />}
      {may.update && !person.verified && !person.suspended_at && <Invitation userId={person.id} />}
      {may.changeRole && <Role person={person} />}
      {may.suspend && <Access person={person} />}
      {may.erase && <Erase person={person} />}
    </>
  )
}

function Details({ person: { id, name, email } }: { person: Person }) {
  const form = useForm(userForm, trpc.directory.users.save.mutationOptions(), { values: { name, email }, input: (values) => ({ userId: id, ...values }), saved: 'Details saved.' })
  return (
    <Form form={form}>
      <Input label="Name" required maxLength={255} autoComplete="off" {...form.field('name')} />
      <Input
        label="Email"
        type="email"
        description="A new address must be confirmed before the person can use the site again."
        required
        maxLength={255}
        autoComplete="off"
        {...form.field('email')}
      />
      <div>
        <Submit>Save details</Submit>
      </div>
    </Form>
  )
}

function OtherFields({ person: { id, custom, fields } }: { person: Person }) {
  const form = useForm(detailsForm, trpc.directory.users.saveFields.mutationOptions(), {
    values: { custom },
    input: (values) => ({ userId: id, ...values }),
    saved: 'Details saved.',
  })
  return (
    <Form form={form}>
      <ExtraFields form={form} fields={fields} />
      <div>
        <Submit variant="default">Save other fields</Submit>
      </div>
    </Form>
  )
}

function SignIn({ person }: { person: Person }) {
  const { id: userId, name, email, byLink, twoStep } = person
  const { passwordLink } = useAccountActions()
  const { users } = trpc.directory
  const force = useMutation(users.forcePassword.mutationOptions({ ...told, onSuccess: () => toast('They choose a new password when they next open the site.', 'success') }))
  const reset = useMutation(users.resetTwoStep.mutationOptions({ ...told, onSuccess: () => toast('Two-step sign-in is off for this person.', 'success') }))
  return (
    <Part title="Password and two-step sign-in">
      <p className="mb-4 text-muted">Nobody can see a password, not even an administrator. The person always chooses their own.</p>
      <div className="flex flex-wrap items-center gap-2">
        {person.verified && !person.suspended_at && (
          <Button busy={passwordLink.isPending} onClick={() => passwordLink.mutate({ userId }, { onSuccess: () => toast(`Link sent to ${email}.`, 'success') })}>
            Send a password reset link
          </Button>
        )}
        {person.must_change_password ? (
          <Badge tone="info">Has to choose a new password</Badge>
        ) : (
          <Button busy={force.isPending} onClick={() => force.mutate({ userId })}>
            Force a password change
          </Button>
        )}
      </div>
      <p className="mt-3 text-sm text-muted">
        {byLink
          ? 'Forcing a change signs nobody out. The person then chooses the new password through a link in their email, so knowing the old one is not enough.'
          : 'Forcing a change signs nobody out, and whoever knows the password now can choose the new one. If a stranger may know it, send a reset link: using it signs everyone else out.'}
      </p>
      <p className="mt-6 mb-3 flex flex-wrap items-center gap-2">
        Two-step sign-in
        <Badge tone={twoStep ? 'success' : 'neutral'}>{twoStep ? 'On' : 'Off'}</Badge>
      </p>
      {twoStep && (
        <Button busy={reset.isPending} confirm={`Turn off two-step sign-in for ${name}? Do this only when you are sure who is asking.`} onClick={() => reset.mutate({ userId })}>
          Reset two-step sign-in
        </Button>
      )}
    </Part>
  )
}

function Invitation({ userId }: { userId: number }) {
  const send = useMutation(trpc.directory.users.resendInvitation.mutationOptions({ ...told, onSuccess: () => toast('New invitation sent.', 'success') }))
  return (
    <Part title="Invitation">
      <p className="mb-4 text-muted">This person has not confirmed their email. A new invitation lets them choose a new password and stops any earlier link.</p>
      <Button busy={send.isPending} onClick={() => send.mutate({ userId })}>
        Send a new invitation
      </Button>
    </Part>
  )
}

function Role({ person: { id, site_role } }: { person: Person }) {
  const form = useForm(roleForm, trpc.directory.users.changeRole.mutationOptions(), {
    values: { role: site_role },
    input: (values) => ({ userId: id, ...values }),
    saved: 'Role changed.',
  })
  return (
    <Part title="Site role">
      <Form form={form}>
        <Select
          label="Role"
          description="Administrators control the whole site. Managers run courses and add members. Members get a role in each course."
          options={siteRoles}
          {...form.field('role')}
        />
        <div>
          <Submit variant="default">Change role</Submit>
        </div>
      </Form>
    </Part>
  )
}

function Access({ person: { id, name, suspended_at } }: { person: Person }) {
  const { suspend, reinstate } = useAccountActions()
  return (
    <Part title="Access">
      {suspended_at ? (
        <>
          <p className="mb-4 text-muted">
            Suspended since <Time value={suspended_at} />. Their work is kept.
          </p>
          <Button busy={reinstate.isPending} onClick={() => reinstate.mutate({ userId: id })}>
            Let them back in
          </Button>
        </>
      ) : (
        <>
          <p className="mb-4 text-muted">Suspending signs this person out and stops them signing in. Their work is kept and you can undo it.</p>
          <Button busy={suspend.isPending} confirm={`Suspend ${name}?`} onClick={() => suspend.mutate({ userId: id })}>
            Suspend account
          </Button>
        </>
      )}
    </Part>
  )
}

function Erase({ person: { id, name } }: { person: Person }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const { erase } = useAccountActions()
  const act = () =>
    erase.mutate(
      { userId: id },
      {
        onSuccess() {
          toast('Account erased.', 'success')
          navigate('/admin/users')
        },
      },
    )
  return (
    <Part title="Erase personal details">
      <p className="mb-4 text-muted">Removes the name, email and sign-in details for good. Submitted work, marks and posts stay under “Former user”.</p>
      <Button variant="danger" onClick={() => setOpen(true)}>
        Erase account
      </Button>
      <EraseModal title={`Erase ${name}?`} act="Erase for good" open={open} close={() => setOpen(false)} busy={erase.isPending} onErase={act}>
        <p>This cannot be undone. The person will not be able to sign in again.</p>
      </EraseModal>
    </Part>
  )
}
