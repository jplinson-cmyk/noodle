import { useQuery } from '@tanstack/react-query'
import { requestForm, requestStates, requestTypes } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { Button, Card, Form, Heading, Load, PageHeader, RadioGroup, Submit, Table, Textarea, TextLink, Time, useForm } from '../../ui/index.ts'

export default function YourData() {
  const page = useQuery(trpc.accounts.requests.queryOptions())
  const contact = page.data?.contact
  const form = useForm(requestForm, trpc.accounts.request.mutationOptions(), {
    values: { type: 'export', note: '' },
    saved: 'Request sent.',
    done() {
      form.reset()
    },
  })
  return (
    <div className="max-w-2xl">
      <PageHeader title="Your data">
        Ask for a copy of what this site keeps about you, or ask us to erase your account.
        {contact && (
          <>
            {' '}
            Questions: <TextLink href={`mailto:${contact}`}>{contact}</TextLink>
          </>
        )}
      </PageHeader>

      <Card className="mb-6">
        <Form form={form}>
          <RadioGroup
            label="What do you want?"
            options={[
              { value: 'export', label: 'A copy of my data', description: 'A ZIP file with your details, work, posts, messages and released marks.' },
              {
                value: 'erase',
                label: 'Erase my account',
                description: 'Your name and details are removed for good and you can no longer log in. Work, marks and posts stay without your name.',
              },
            ]}
            {...form.field('type')}
          />
          <Textarea label="Message for the administrator" description="Optional" rows={3} maxLength={1000} {...form.field('note')} />
          <div>
            <Submit>Send request</Submit>
          </div>
        </Form>
      </Card>

      <Heading className="mb-3">Your requests</Heading>
      <Load query={page}>
        {({ requests }) =>
          requests.length ? (
            <Table
              label="Your requests"
              head={
                <>
                  <th scope="col">Request</th>
                  <th scope="col">Date</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="sr-only">Download</span>
                  </th>
                </>
              }
            >
              {requests.map((request) => (
                <tr key={request.id}>
                  <th scope="row">{requestTypes[request.type]}</th>
                  <td>
                    <Time value={request.created_at} />
                  </td>
                  <td>{requestStates[request.status]}</td>
                  <td>
                    {request.url && (
                      <Button size="sm" icon="arrow-down-tray" href={request.url} download>
                        Download
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className="text-muted">You have not asked for anything yet.</p>
          )
        }
      </Load>
    </div>
  )
}
