import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { courseRoles } from '../../../shared/people.ts'
import { deeds, lookBack, type ParticipationFilters } from '../../../shared/reports.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Button, Checkbox, EmptyState, Heading, Modal, Pagination, Select, Table, toast, useList } from '../../ui/index.ts'
import { SendMessage } from '../people/enrolment-dialogs.tsx'
import { people } from '../people/parts.tsx'
import { GroupSelect, OldViews, ReportPage } from './parts.tsx'

type Data = Answer['reports']['participation']

/** Course participation: who opened an activity or added work to it, and a message to who did not. */
export default function Participation() {
  const courseId = useNumber('course')
  const [{ page, ...list }, setList] = useList({ activityId: 0, period: 0, role: 'student', action: 'views', group: 0, page: 1 })
  // The server leaves out what makes no sense in an address.
  const filters = list as ParticipationFilters
  const query = useQuery(trpc.reports.participation.queryOptions({ courseId, ...filters, page }, { placeholderData: keepPreviousData }))
  return (
    <ReportPage title="Course participation" query={query}>
      {(data, groups) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Select
              label="Activity"
              options={[{ value: 0, label: 'Choose...' }, ...data.activities]}
              value={list.activityId}
              onChange={(activityId: number) => setList({ activityId })}
            />
            <Select
              label="Look back"
              options={[{ value: 0, label: 'All days' }, ...lookBack.map((days) => ({ value: days, label: days === 1 ? '1 day' : `${days} days` }))]}
              value={list.period}
              onChange={(period: number) => setList({ period })}
            />
            <Select label="Show only" options={{ any: 'Any role', ...courseRoles }} value={list.role} onChange={(role: string) => setList({ role })} />
            <Select label="Show actions" options={deeds} value={list.action} onChange={(action: string) => setList({ action })} />
            <GroupSelect groups={groups} value={list.group} onChange={setList} />
          </div>
          {data.title === null ? (
            <EmptyState icon="chart-bar" title="Choose an activity">
              You then see how often each person opened it or added work to it.
            </EmptyState>
          ) : !data.isCounted ? (
            <EmptyState icon="chart-bar" title="Posts are not counted for this kind of activity" />
          ) : data.total === 0 ? (
            <EmptyState icon="users" title="No participants found" />
          ) : (
            // Other filters, other people: what was ticked is gone. Another page keeps it.
            <People key={JSON.stringify(filters)} courseId={courseId} filters={filters} data={data} loading={query.isPlaceholderData}>
              <Pagination page={page} perPage={data.perPage} total={data.total} />
            </People>
          )}
          <OldViews />
        </>
      )}
    </ReportPage>
  )
}

function People({
  courseId,
  filters,
  data: { title, total, people: rows },
  loading,
  children,
}: {
  courseId: number
  filters: ParticipationFilters
  data: Data
  loading: boolean
  children: ReactNode
}) {
  const [ids, setIds] = useState<number[]>([])
  const [writes, setWrites] = useState(false)
  const [busy, setBusy] = useState(false)
  const here = rows.map((row) => row.id)
  const count = here.filter((id) => ids.includes(id)).length
  const without = (gone: number[]) => ids.filter((id) => !gone.includes(id))
  const close = () => setWrites(false)

  const idle = async () => {
    setBusy(true)
    try {
      setIds(await api.reports.idle.query({ courseId, ...filters }))
    } catch (error) {
      toast(failure(error).message, 'danger')
    }
    setBusy(false)
  }

  return (
    <>
      <div>
        <Heading>{title}</Heading>
        <p role="status">{total === 1 ? '1 participant' : `${total} participants`}</p>
      </div>
      <Table
        label={title ?? ''}
        head={
          <>
            <th scope="col" className="w-10">
              <Checkbox
                hideLabel
                label="Select everyone on this page"
                disabled={loading}
                partly={count > 0 && count < here.length}
                value={count === here.length}
                onChange={(on: boolean) => setIds([...without(here), ...(on ? here : [])])}
              />
            </th>
            <th scope="col">Name</th>
            <th scope="col">{filters.action === 'posts' ? 'Posts' : 'Views'}</th>
          </>
        }
      >
        {rows.map(({ id, name, times }) => (
          <tr key={id}>
            <td>
              <Checkbox hideLabel label={`Select ${name}`} disabled={loading} value={ids.includes(id)} onChange={(on: boolean) => setIds(on ? [...ids, id] : without([id]))} />
            </td>
            <th scope="row" className="wrap-anywhere">
              {name}
            </th>
            <td className="whitespace-nowrap">{times > 0 ? `Yes (${times})` : 'No'}</td>
          </tr>
        ))}
      </Table>
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <Button busy={busy} onClick={idle}>
          Select everyone with No
        </Button>
        <Button variant="primary" disabled={ids.length === 0} onClick={() => setWrites(true)}>
          Send a message
        </Button>
        <span role="status" className="text-sm text-muted">
          {ids.length > 0 && `${ids.length} selected`}
        </span>
      </div>
      <Modal title={`Send a message to ${people(ids.length)}`} open={writes} onOpenChange={close}>
        <SendMessage
          courseId={courseId}
          ids={ids}
          close={() => {
            setIds([])
            close()
          }}
        />
      </Modal>
    </>
  )
}
