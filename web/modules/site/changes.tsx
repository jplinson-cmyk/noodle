import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { EmptyState, Load, PageHeader, Pagination, Table, Time, useList } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

export default function SettingChangesPage() {
  const [list] = useList({ page: 1 })
  const page = Math.max(1, list.page)
  const changes = useQuery(trpc.site.changes.queryOptions({ page }, { placeholderData: keepPreviousData }))
  return (
    <Load query={changes} whole>
      {({ rows, total, perPage }) => (
        <>
          <PageHeader title="Setting changes" breadcrumbs={adminCrumbs('Reports', 'Setting changes')} />
          {total === 0 ? (
            <EmptyState icon="clipboard-document-list" title="No setting has changed yet" />
          ) : (
            <Table
              label="Setting changes"
              head={
                <>
                  <th scope="col">Time</th>
                  <th scope="col">Who</th>
                  <th scope="col">Setting</th>
                  <th scope="col">Old value</th>
                  <th scope="col">New value</th>
                </>
              }
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap">
                    <Time value={row.at} />
                  </td>
                  <td>{row.who}</td>
                  <td>{row.setting}</td>
                  <td className="min-w-32 wrap-anywhere">{row.old}</td>
                  <td className="min-w-32 wrap-anywhere">{row.now}</td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}
