import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type LogFilters, logActions, logLevels, logOrigins, maxLogLines } from '../../../shared/reports.ts'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { DateTimeField, EmptyState, Pagination, Select, useList } from '../../ui/index.ts'
import { LogTable } from './log-table.tsx'
import { GroupSelect, Note, ReportPage, useDownload } from './parts.tsx'

const formats = { csv: 'Comma separated values (.csv)', xlsx: 'Microsoft Excel (.xlsx)', html: 'HTML table', json: 'JSON' }

export default function Logs() {
  const courseId = useNumber('course')
  const [{ page, ...list }, setList] = useList({ group: 0, person: 0, day: '', activityId: 0, action: '', level: '', origin: '', page: 1 })
  // The server leaves out what makes no sense in an address.
  const filters = list as LogFilters
  const query = useQuery(trpc.reports.logs.queryOptions({ courseId, ...filters, page }, { placeholderData: keepPreviousData }))
  const code = useCourse(courseId).data?.code ?? 'course'
  const download = useDownload(courseId, 'logs')
  return (
    <ReportPage title="Logs" query={query}>
      {({ rows, total, perPage, people, activities, leavesOut }, groups) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <GroupSelect groups={groups} value={list.group} onChange={setList} />
            <Select label="User" options={[{ value: 0, label: 'All participants' }, ...people]} value={list.person} onChange={(person: number) => setList({ person })} />
            <DateTimeField date label="Day" value={list.day} onChange={(day: string | null) => setList({ day: day ?? '' })} />
            <Select
              label="Activity"
              options={[{ value: 0, label: 'All activities' }, ...activities]}
              value={list.activityId}
              onChange={(activityId: number) => setList({ activityId })}
            />
            <Select label="Actions" options={{ '': 'All actions', ...logActions }} value={list.action} onChange={(action: string) => setList({ action })} />
            <Select label="Education level" options={{ '': 'All events', ...logLevels }} value={list.level} onChange={(level: string) => setList({ level })} />
            <Select label="Origin" options={{ '': 'All sources', ...logOrigins }} value={list.origin} onChange={(origin: string) => setList({ origin })} />
          </div>
          {leavesOut && <Note>Work and marks of assignments that hide names for marking are left out of a list about one person or group.</Note>}
          {total === 0 ? (
            <EmptyState icon="clipboard-document-list" title="Nothing in the log for this choice" />
          ) : (
            <>
              <LogTable label="Logs" rows={rows} />
              <Pagination page={page} perPage={perPage} total={total} />
              <Select
                label="Download table data as"
                empty="Choose..."
                options={formats}
                value=""
                disabled={download.isPending}
                description={
                  total > maxLogLines &&
                  `The file holds the newest ${maxLogLines.toLocaleString('en')} of these ${total.toLocaleString('en')} lines. Choose a day or a person for the others.`
                }
                onChange={(format: string | null) => format && download.mutate({ name: `${code} logs`, format, filters })}
                className="max-w-xs"
              />
            </>
          )}
        </>
      )}
    </ReportPage>
  )
}
