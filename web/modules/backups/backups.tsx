import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Button, EmptyState, Load, PageHeader, Pagination, SearchField, useList } from '../../ui/index.ts'
import { adminCrumbs } from '../site/crumbs.ts'
import { BackupTable, whileMaking } from './rows.tsx'

export default function Backups() {
  const [list, setList] = useList({ search: '', page: 1 })
  const query = useQuery(trpc.backups.list.queryOptions({ search: list.search.slice(0, 200), page: list.page || 1 }, { placeholderData: keepPreviousData, ...whileMaking }))
  return (
    <Load query={query} whole>
      {({ backups, total, perPage, canRestore }) => (
        <>
          <PageHeader title="Backups" breadcrumbs={adminCrumbs('Courses', 'Backups')} actions={canRestore && <Button to="/admin/restore">Restore a course</Button>}>
            To make one, open a course and choose Backup in its More menu.
          </PageHeader>
          <div className="mb-4">
            <SearchField label="Search by course" value={list.search} onChange={(search) => setList({ search })} />
          </div>
          {total === 0 ? (
            <EmptyState icon="archive-box" title={list.search ? 'No backups match' : 'No backups yet'} />
          ) : (
            <BackupTable label="Backups" backups={backups} canRestore={canRestore} withCourse />
          )}
          <Pagination page={list.page || 1} perPage={perPage} total={total} />
        </>
      )}
    </Load>
  )
}
