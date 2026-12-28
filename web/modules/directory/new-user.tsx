import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { newUserForm, siteRoles } from '../../../shared/directory.ts'
import { timeZones } from '../../../shared/time.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { usePerson } from '../../app/start.ts'
import { Button, Checkbox, Form, FormSection, Input, Load, PageHeader, Select, Submit, toast, useForm } from '../../ui/index.ts'
import { ExtraFields } from '../accounts/parts.tsx'
import { crumbs } from './parts.tsx'

const shown = (zone: string) => zone.replaceAll('_', ' ')

export default function NewUser() {
  const lists = useQuery(trpc.directory.users.newForm.queryOptions())
  return (
    <Load query={lists} whole>
      {(lists) => <NewUserForm {...lists} />}
    </Load>
  )
}

function NewUserForm({ roles, cohorts, siteTimezone, fields, custom, invitationDays }: Answer['directory']['users']['newForm']) {
  const { isAdmin } = usePerson()
  const navigate = useNavigate()
  const form = useForm(newUserForm, trpc.directory.users.add.mutationOptions(), {
    values: { name: '', email: '', role: 'member', timezone: null, cohort_id: null, invite: true, password: '', must_change: true, custom },
    done(_, { invite, email }) {
      toast(invite ? `Invitation sent to ${email}.` : `Account made for ${email}. No email was sent.`, 'success')
      navigate('/admin/users')
    },
  })
  const { invite } = form.values

  return (
    <>
      <PageHeader title="Add a new user" breadcrumbs={crumbs('Users', { label: 'Browse list of users', to: '/admin/users' }, { label: 'Add a new user' })}>
        {invite ? `They get an email with a link to choose their own password. The link works for ${invitationDays} days.` : 'No email is sent. Give them the password yourself.'}
      </PageHeader>
      <Form form={form} className="">
        <FormSection title="General" open>
          <Input label="Name" required maxLength={255} autoComplete="off" {...form.field('name')} />
          <Input label="Email address" type="email" required maxLength={255} autoComplete="off" {...form.field('email')} />
          {roles.length > 1 && (
            <Select
              label="Site role"
              description="Most people are members. Their role in each course is set in that course."
              options={roles.map((role) => ({ value: role, label: siteRoles[role] }))}
              {...form.field('role')}
            />
          )}
          <Select
            label="Time zone"
            empty={`Same as the site (${shown(siteTimezone)})`}
            options={timeZones().map((zone) => ({ value: zone, label: shown(zone) }))}
            {...form.field('timezone')}
          />
          {cohorts.length > 0 && <Select label="Cohort" empty="None" options={cohorts.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('cohort_id')} />}
          {isAdmin && <Checkbox label="Send an invitation" {...form.field('invite')} />}
          {!invite && (
            <>
              <Input
                label="Password"
                type="password"
                description="The account works at once, so check that the email address is right."
                required
                autoComplete="new-password"
                {...form.field('password')}
              />
              <Checkbox label="They choose a new password when they first log in" {...form.field('must_change')} />
            </>
          )}
        </FormSection>
        {fields.length > 0 && (
          <FormSection title="Other fields" open>
            <ExtraFields form={form} fields={fields} />
          </FormSection>
        )}
        <div className="mt-6 flex gap-2">
          <Submit>{invite ? 'Send invitation' : 'Add user'}</Submit>
          <Button to="/admin/users">Cancel</Button>
        </div>
      </Form>
    </>
  )
}
