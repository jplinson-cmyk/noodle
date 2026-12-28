import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { EmptyState, FieldGroup, Load, PageHeader, Pagination, SearchField, Select, Table, TextLink, Time, useList } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

const kinds = { agreed: 'People who agreed', missing: 'People who have not agreed to the current version' }

export default function Agreements() {
  const policyId = useNumber('policy')
  const [list, setList] = useList({ q: '', show: 'agreed', page: 1 })
  const show = list.show === 'missing' ? 'missing' : 'agreed'
  const page = useQuery(trpc.directory.policies.agreements.queryOptions({ policyId, q: list.q.slice(0, 100), show, page: list.page || 1 }, { placeholderData: keepPreviousData }))
  return (
    <Load query={page} whole>
      {({ title, version, people, total, perPage }) => (
        <>
          <PageHeader
            title={`Agreements to ${title}`}
            tabTitle="Agreements"
            breadcrumbs={crumbs('Users', { label: 'Policies', to: '/admin/policies' }, { label: title, to: `/admin/policies/${policyId}` }, { label: 'Agreements' })}
          >
            The current version is {version}.
          </PageHeader>
          <search className="mb-4 grid gap-4 sm:grid-cols-2">
            <FieldGroup label="Name or email">
              <SearchField label="Name or email" placeholder="" value={list.q} onChange={(q) => setList({ q })} className="w-full" />
            </FieldGroup>
            <Select label="Show" options={kinds} value={show} onChange={(show) => setList({ show })} />
          </search>
          {total === 0 ? (
            <EmptyState icon="users" title="No one matches" />
          ) : (
            <Table
              label={kinds[show]}
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col" className={show === 'agreed' ? 'max-sm:hidden' : undefined}>
                    Email address
                  </th>
                  {show === 'agreed' && (
                    <>
                      <th scope="col">Version</th>
                      <th scope="col">Agreed on</th>
                    </>
                  )}
                </>
              }
            >
              {people.map((person) => (
                <tr key={person.key}>
                  <th scope="row">
                    <TextLink to={`/admin/users/${person.id}`}>{person.name}</TextLink>
                  </th>
                  <td className={show === 'agreed' ? 'wrap-anywhere max-sm:hidden' : 'wrap-anywhere'}>{person.email}</td>
                  {show === 'agreed' && (
                    <>
                      <td>{person.version}</td>
                      <td>
                        <Time value={person.agreed_at} />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={list.page} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}
