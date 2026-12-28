import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ActivityPage } from '../../../../web/app/activity.tsx'
import { useNumber } from '../../../../web/app/address.ts'
import { Button, EmptyState, GroupMenu, Menu, MenuItem, Pagination, Table, TextLink, useList } from '../../../../web/ui/index.ts'
import { trpc } from './api.ts'

/** How far every student is with the list. */
export default function Overview() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ group: 0, page: 1 })
  const input = { activityId, group: list.group || null, page: list.page || 1 }
  const query = useQuery(trpc.overview.queryOptions(input, { placeholderData: keepPreviousData }))
  const here = `/addons/checklist/activities/${activityId}/overview`
  return (
    <ActivityPage activityId={activityId} query={query} heading="Students">
      {({ menu, group, isEmpty, page, perPage, total, students }) => (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <GroupMenu menu={menu} value={group} onChange={(group) => setList({ group })} />
            {total > 0 && !isEmpty && (
              <Menu
                trigger={
                  <Button icon="arrow-down-tray" iconEnd="chevron-down">
                    Download
                  </Button>
                }
              >
                <MenuItem href={download(here, 'xlsx', group)}>Microsoft Excel (.xlsx)</MenuItem>
                <MenuItem href={download(here, 'csv', group)}>Comma separated values (.csv)</MenuItem>
              </Menu>
            )}
          </div>
          {isEmpty ? (
            <EmptyState icon="check-circle" title="This list has no items yet" />
          ) : total === 0 ? (
            <EmptyState icon="users" title="No students here" />
          ) : (
            <>
              <Table
                label="Students"
                head={
                  <>
                    <th scope="col">Student</th>
                    <th scope="col">Done</th>
                  </>
                }
              >
                {students.map(({ id, name, progress: { done, all }, byStudent }) => (
                  <tr key={id}>
                    <th scope="row" className="w-1/2 wrap-anywhere">
                      <TextLink to={`${here}/${id}`} className="flex min-h-11 items-center">
                        {name}
                      </TextLink>
                    </th>
                    <td>
                      <span className="tabular-nums">{`${done} of ${all}`}</span>
                      <div className="strand mt-1 h-2!" aria-hidden="true">
                        <div className="strand-done" style={{ width: `${all ? Math.round((100 * done) / all) : 0}%` }} />
                      </div>
                      {byStudent && <span className="mt-1 block text-sm text-muted">{`Ticked by the student: ${byStudent.done} of ${byStudent.all}`}</span>}
                    </td>
                  </tr>
                ))}
              </Table>
              <Pagination page={page} perPage={perPage} total={total} />
            </>
          )}
        </div>
      )}
    </ActivityPage>
  )
}

const download = (here: string, format: string, group: number | null) => `${here}/download?${new URLSearchParams({ format, ...(group !== null && { group: String(group) }) })}`
