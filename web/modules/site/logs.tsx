import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { trpc } from '../../app/api.ts'
import { Button, DateTimeField, EmptyState, Load, PageHeader, Pagination, SearchField, Select, Table, Time, useList } from '../../ui/index.ts'
import { adminCrumbs } from './crumbs.ts'

const none = { person: '', course: '', event: '', from: '', to: '' }

export default function LogsPage() {
  const [{ page, ...filters }, setList] = useList({ ...none, page: 1 })
  const logs = useQuery(trpc.site.logs.queryOptions({ ...filters, page: Math.max(1, page) }, { placeholderData: keepPreviousData }))
  const names = useQuery(trpc.site.eventNames.queryOptions())
  const used = Object.entries(filters).filter(([, value]) => value !== '')

  return (
    <Load query={logs} whole>
      {({ rows, total, perPage }) => (
        <>
          <PageHeader
            title="Logs"
            breadcrumbs={adminCrumbs('Reports', 'Logs')}
            actions={
              // The file has every entry that matches, not only this page.
              <Button icon="arrow-down-tray" href={`/admin/audit/export?${new URLSearchParams(used)}`} download>
                Download CSV
              </Button>
            }
          >
            Who did what, newest first. Entries cannot be changed.
          </PageHeader>

          <div className="mb-6 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Labelled label="Person">
              <SearchField label="Person" placeholder="Name or email" className="w-full" value={filters.person} onChange={(person) => setList({ person })} />
            </Labelled>
            <Labelled label="Course">
              <SearchField label="Course" placeholder="Title or code" className="w-full" value={filters.course} onChange={(course) => setList({ course })} />
            </Labelled>
            <Select label="Event" empty="All events" options={names.data ?? []} value={filters.event} onChange={(event) => setList({ event: event ?? '' })} />
            <DateTimeField date label="From" value={filters.from} onChange={(from) => setList({ from: from ?? '' })} />
            <DateTimeField date label="To" value={filters.to} onChange={(to) => setList({ to: to ?? '' })} />
          </div>
          {used.length > 0 && (
            <Button size="sm" className="mb-4" onClick={() => setList(none)}>
              Clear filters
            </Button>
          )}

          {rows.length === 0 && page <= 1 ? (
            <EmptyState icon="clipboard-document-list" title="No events match">
              Try fewer filters or other dates.
            </EmptyState>
          ) : (
            <Table
              label="Logs"
              head={
                <>
                  <th scope="col">Time</th>
                  <th scope="col">Who</th>
                  <th scope="col">Affected people</th>
                  <th scope="col">Event</th>
                  <th scope="col">Record</th>
                  <th scope="col">Course</th>
                  <th scope="col">Details</th>
                  <th scope="col">IP address</th>
                </>
              }
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap">
                    <Time value={row.at} />
                  </td>
                  <td>{row.who}</td>
                  <td>{row.affected ?? '–'}</td>
                  <td>{row.event}</td>
                  <td>{row.record ?? '–'}</td>
                  <td>{row.course ?? '–'}</td>
                  <td className="min-w-40 wrap-anywhere">
                    {row.details.map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                  </td>
                  <td className="whitespace-nowrap">{row.ip ?? '–'}</td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={Math.max(1, page)} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}

/** The search fields of the kit have a name for screen readers only. */
const Labelled = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field">
    <span aria-hidden="true" className="field-label">
      {label}
    </span>
    {children}
  </div>
)
