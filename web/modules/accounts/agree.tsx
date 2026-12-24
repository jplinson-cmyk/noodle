import { useQuery } from '@tanstack/react-query'
import { agreeForm } from '../../../shared/accounts.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { logOut, startAnew, useArrivalPage } from '../../app/start.ts'
import { Badge, Button, Card, Checkbox, EmptyState, ErrorText, Form, Load, Markdown, PageHeader, Submit, useForm } from '../../ui/index.ts'

export default function Agree() {
  const arrival = useArrivalPage()
  const pending = useQuery(trpc.accounts.pendingPolicies.queryOptions())
  return (
    <div className="max-w-2xl">
      <PageHeader title="Policies">{pending.data?.length ? 'Please read these and agree to them before you go on.' : null}</PageHeader>
      <Load
        query={pending}
        empty={
          <EmptyState
            icon="check-circle"
            title="You have agreed to every policy"
            actions={
              <Button variant="primary" to={arrival}>
                Continue
              </Button>
            }
          />
        }
      >
        {/* Ticks belong to the text that was read, so a changed policy starts the form again. */}
        {(policies) => <AgreeForm key={policies.map(({ id, version }) => `${id} ${version}`).join()} policies={policies} />}
      </Load>
    </div>
  )
}

function AgreeForm({ policies }: { policies: Answer['accounts']['pendingPolicies'] }) {
  const arrival = useArrivalPage()
  const form = useForm(agreeForm, trpc.accounts.agree.mutationOptions(), {
    values: { versions: Object.fromEntries(policies.map(({ id, version }) => [id, version])), agreed: [] },
    done: () => startAnew(arrival),
  })
  const { agreed } = form.values
  return (
    <Form form={form} className="flex flex-col gap-4">
      {policies.map(({ id, title, optional, summary, body }) => (
        <Card key={id}>
          <h2 className="text-lg font-bold">
            {title} {optional && <Badge>Optional</Badge>}
          </h2>
          {summary && <Markdown text={summary} className="mt-2" />}
          <details className="mt-3">
            <summary className="cursor-pointer text-accent-content">Read the full text of {title}</summary>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard has to be able to scroll it */}
            <section className="mt-3 max-h-96 overflow-y-auto rounded-md border border-line p-4" tabIndex={0} aria-label={title}>
              <Markdown text={body} />
            </section>
          </details>
          <Checkbox
            className="mt-4"
            label={`I have read this and I agree: ${title}`}
            value={agreed.includes(id)}
            onChange={(yes) => form.set('agreed', yes ? [...agreed, id] : agreed.filter((one) => one !== id))}
          />
        </Card>
      ))}
      <ErrorText>{form.errors.agreed}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <Submit>Continue</Submit>
        <Button variant="ghost" confirm="You cannot use the site without agreeing. Log out now?" onClick={logOut}>
          I do not agree
        </Button>
      </div>
    </Form>
  )
}
