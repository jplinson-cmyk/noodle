import { useMutation, useQuery } from '@tanstack/react-query'
import { policyStates, policyTypes } from '../../../shared/directory.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, Button, EmptyState, Load, PageHeader, Table, TextLink, toast } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

const State = ({ status }: { status: keyof typeof policyStates }) => <Badge tone={status === 'active' ? 'success' : 'neutral'}>{policyStates[status]}</Badge>

export default function Policies() {
  const list = useQuery(trpc.directory.policies.list.queryOptions())
  const { policies: api } = trpc.directory
  const turn = useMutation(api.switch.mutationOptions({ ...told, onSuccess: () => toast('Policy saved.', 'success') }))
  const remove = useMutation(api.remove.mutationOptions({ ...told, onSuccess: () => toast('Policy deleted.', 'success') }))
  return (
    <Load query={list} whole>
      {(policies) => (
        <>
          <PageHeader
            title="Policies"
            breadcrumbs={crumbs('Users', { label: 'Policies' })}
            actions={
              <Button variant="primary" icon="plus" to="/admin/policies/create">
                New policy
              </Button>
            }
          >
            Texts people agree to before they use the site.
          </PageHeader>
          {policies.length === 0 ? (
            <EmptyState icon="document-text" title="No policies yet">
              Nobody is asked to agree to anything.
            </EmptyState>
          ) : (
            <Table
              label="Policies"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col" className="max-sm:hidden">
                    Type
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Who can read it
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Status
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Version
                  </th>
                  <th scope="col" className="max-sm:hidden">
                    Agreements
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {policies.map(({ id, title, type, audience, status, version, optional, everAgreed, agreed }) => (
                <tr key={id}>
                  <th scope="row" className="min-w-36">
                    <TextLink to={`/admin/policies/${id}`}>{title}</TextLink>
                    <span className="block text-sm font-normal text-muted">{optional ? 'Optional' : 'Everyone has to agree'}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-sm font-normal sm:hidden">
                      <State status={status} />
                      <TextLink to={`/admin/policies/${id}/agreements`}>{agreed} agreed</TextLink>
                    </span>
                  </th>
                  <td className="max-sm:hidden">{policyTypes[type]}</td>
                  <td className="max-sm:hidden">{audience === 'everyone' ? 'Everyone' : 'Signed in'}</td>
                  <td className="max-sm:hidden">
                    <State status={status} />
                  </td>
                  <td className="max-sm:hidden">{version}</td>
                  <td className="max-sm:hidden">
                    <TextLink to={`/admin/policies/${id}/agreements`}>
                      {agreed}
                      <span className="sr-only"> people agreed to {title}</span>
                    </TextLink>
                  </td>
                  <td className="w-px whitespace-nowrap">
                    {status === 'active' ? (
                      <Button size="sm" busy={turn.isPending} aria-label={`Switch off ${title}`} onClick={() => turn.mutate({ policyId: id, on: false })}>
                        Switch off
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        busy={turn.isPending}
                        aria-label={`Switch on ${title}`}
                        confirm={optional ? `Switch on ${title}?` : `Switch on ${title}? Everyone, you too, has to agree before they can go on.`}
                        onClick={() => turn.mutate({ policyId: id, on: true })}
                      >
                        Switch on
                      </Button>
                    )}
                    {everAgreed === 0 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="trash"
                        aria-label={`Delete ${title}`}
                        confirm={`Delete ${title}? This cannot be undone.`}
                        onClick={() => remove.mutate({ policyId: id })}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Load>
  )
}
