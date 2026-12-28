import { useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useCurrentPerson } from '../../app/start.ts'
import { Alert, Button, Card, Load, PageHeader } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

export default function MailPage() {
  const mail = useQuery(trpc.site.mail.queryOptions())
  const person = useCurrentPerson()
  const test = useMutation(trpc.site.testMail.mutationOptions())
  return (
    <Load query={mail} whole>
      {({ works, server, sender, replyTo }) => (
        <>
          <PageHeader title="Test outgoing email" breadcrumbs={adminCrumbs('Server', 'Test outgoing email')} />
          {!works && (
            <Alert tone="warning" className="mb-6 max-w-3xl">
              This server does not send email yet. Messages are only written to a file. Set the mail connection in the .env file on the server.
            </Alert>
          )}
          <Card className="max-w-3xl">
            <dl className="mb-6 grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
              {Object.entries({ Method: works ? 'SMTP' : 'Written to a file', Server: server, Sender: sender, 'Replies go to': replyTo ?? 'The sender address' }).map(
                ([label, value]) =>
                  value && (
                    <div key={label} className="sm:contents">
                      <dt className="font-bold">{label}</dt>
                      <dd className="wrap-anywhere">{value}</dd>
                    </div>
                  ),
              )}
            </dl>
            <div aria-live="polite">
              {test.data && (
                <Alert tone={test.data.tone} className="mb-4">
                  {test.data.text}
                </Alert>
              )}
              {test.error && (
                <Alert tone="warning" className="mb-4">
                  {failure(test.error).message}
                </Alert>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button variant="primary" busy={test.isPending} className="max-w-full wrap-anywhere" onClick={() => test.mutate()}>
                Send a test email to {person?.email}
              </Button>
              <Button variant="ghost" to="/admin/settings/email">
                Change the sender
              </Button>
            </div>
          </Card>
        </>
      )}
    </Load>
  )
}
