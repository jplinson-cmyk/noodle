import { useMutation, useQuery } from '@tanstack/react-query'
import { messagePreferences, privacyChoices } from '../../../shared/messages.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Avatar, Button, Checkbox, Form, Heading, Load, PageHeader, RadioGroup, Submit, TextLink, useForm } from '../../ui/index.ts'

export default function MessagePreferences() {
  return (
    <Load query={useQuery(trpc.messages.preferences.queryOptions())} whole>
      {({ values, blocked }) => (
        <>
          <PageHeader title="Message preferences" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Message preferences' }]} />
          <Choices values={values} />
          <Heading className="mt-10 mb-3 text-2xl/7">Blocked users</Heading>
          <Blocked people={blocked} />
        </>
      )}
    </Load>
  )
}

type Data = Answer['messages']['preferences']

function Choices({ values }: { values: Data['values'] }) {
  const form = useForm(messagePreferences, trpc.messages.savePreferences.mutationOptions(), { values, saved: 'Changes saved' })
  return (
    <Form form={form} className="flex max-w-xl flex-col gap-6">
      <RadioGroup label="Who can write to you" description="Teachers of your courses and site staff can always write to you." options={privacyChoices} {...form.field('privacy')} />
      <Checkbox label="Use enter to send" description="Shift and Enter together start a new line." {...form.field('enter')} />
      <p>
        <TextLink to="/preferences/notifications">Notification preferences</TextLink>
      </p>
      <div>
        <Submit>Save changes</Submit>
      </div>
    </Form>
  )
}

function Blocked({ people }: { people: Data['blocked'] }) {
  const unblock = useMutation(trpc.messages.unblock.mutationOptions(told))
  if (!people.length) return <p className="text-muted">You have not blocked anyone.</p>
  return (
    <ul className="max-w-xl divide-y divide-line rounded-md border border-line bg-surface">
      {people.map((person) => (
        <li key={person.id} className="flex items-center gap-3 px-4 py-3">
          <Avatar name={person.name} picture={person.picture} />
          <span className="min-w-0 flex-1 truncate">{person.name}</span>
          <Button size="sm" onClick={() => unblock.mutate({ userId: person.id })} aria-label={`Unblock ${person.name}`}>
            Unblock
          </Button>
        </li>
      ))}
    </ul>
  )
}
