import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { CompletionFilters } from '../../../shared/reports.ts'
import { showTime } from '../../../shared/time.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { told } from '../../app/failure.ts'
import { useClock } from '../../app/start.ts'
import { ActivityIcon, Button, cx, EmptyState, Icon, InitialsBar, Pagination, Select, Table, useList } from '../../ui/index.ts'
import { GroupSelect, Note, ReportPage, useDownload } from './parts.tsx'

type Data = Answer['reports']['completion']
type Student = Data['students'][number]

/** Activity completion: who has finished what, and a box for staff to say so themselves. */
export default function Completion() {
  const courseId = useNumber('course')
  const [{ page, ...list }, setList] = useList({ group: 0, section: 0, first: '', last: '', page: 1 })
  // The server leaves out what makes no sense in an address.
  const filters: CompletionFilters = list
  const query = useQuery(trpc.reports.completion.queryOptions({ courseId, ...filters, page }, { placeholderData: keepPreviousData }))
  const code = useCourse(courseId).data?.code ?? 'course'
  const download = useDownload(courseId, 'activity-completion')
  const save = (format: string) => download.mutate({ name: `${code} activity completion`, format, filters })
  return (
    <ReportPage title="Activity completion" query={query}>
      {(data, groups) =>
        !data.isOn ? (
          <EmptyState
            icon="check-circle"
            title="Completion tracking is off in this course"
            actions={data.canEdit && <Button to={`/courses/${courseId}/settings`}>Open the course settings</Button>}
          />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <GroupSelect groups={groups} value={list.group} onChange={setList} />
              <Select label="Section" options={[{ value: 0, label: 'All sections' }, ...data.sections]} value={list.section} onChange={(section: number) => setList({ section })} />
            </div>
            <InitialsBar label="First name" value={list.first} onChange={(first) => setList({ first })} />
            <InitialsBar label="Last name" value={list.last} onChange={(last) => setList({ last })} />
            {data.activities.length === 0 ? (
              <EmptyState icon="check-circle" title="No activities have completion conditions">
                Set them in the settings of an activity, under Completion conditions.
              </EmptyState>
            ) : data.total === 0 ? (
              <EmptyState icon="users" title="No students found" />
            ) : (
              <>
                <Note>Select a box to mark someone complete or incomplete yourself. A red border means a member of staff did that.</Note>
                <Matrix courseId={courseId} data={data} />
                <Pagination page={page} perPage={data.perPage} total={data.total} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" icon="arrow-down-tray" disabled={download.isPending} onClick={() => save('csv')}>
                    Download as CSV
                  </Button>
                  <Button size="sm" icon="arrow-down-tray" disabled={download.isPending} onClick={() => save('xlsx')}>
                    Download as Excel
                  </Button>
                </div>
              </>
            )}
          </>
        )
      }
    </ReportPage>
  )
}

function Matrix({ courseId, data: { activities, students } }: { courseId: number; data: Data }) {
  const set = useMutation(trpc.reports.setCompletion.mutationOptions(told))
  return (
    <Table
      label="Activity completion"
      head={
        <>
          <th scope="col" className="sticky start-0 z-10 bg-surface">
            Name
          </th>
          {activities.map(({ id, title, icon, category }) => (
            <th key={id} scope="col" className="min-w-24 align-bottom">
              <Link to={`/activities/${id}`} className="flex flex-col items-center gap-1 text-center text-sm whitespace-normal text-accent-content hover:underline">
                <ActivityIcon icon={icon} category={category} size={24} />
                <span className="line-clamp-3 wrap-anywhere">{title}</span>
              </Link>
            </th>
          ))}
        </>
      }
    >
      {students.map((student) => (
        <tr key={student.id}>
          <th scope="row" className="sticky start-0 z-10 bg-surface wrap-anywhere max-md:max-w-36">
            {student.name}
          </th>
          {activities.map((activity, place) => (
            <td key={activity.id} className="text-center">
              <Box
                student={student}
                activity={activity}
                cell={student.cells[place] ?? null}
                busy={set.isPending && set.variables.activityId === activity.id && set.variables.userId === student.id}
                onChange={(done) => set.mutate({ courseId, activityId: activity.id, userId: student.id, done })}
              />
            </td>
          ))}
        </tr>
      ))}
    </Table>
  )
}

function Box({
  student,
  activity,
  cell,
  busy,
  onChange,
}: {
  student: Student
  activity: Data['activities'][number]
  cell: Student['cells'][number]
  busy: boolean
  onChange: (done: boolean) => void
}) {
  const { zone, clock } = useClock()
  const done = cell?.state === 'done' ? cell : null
  const failed = cell?.state === 'failed'
  const state = done ? `${done.at ? `Done on ${showTime(done.at, zone, clock)}` : 'Done'}${done.byStaff ? ' (set by staff)' : ''}` : failed ? 'Did not pass' : 'Not done'
  const next = done ? 'Mark incomplete' : 'Mark complete'
  return (
    <button
      type="button"
      title={`${state}. ${next}`}
      aria-label={`${student.name}, ${activity.title}: ${state}. ${next}`}
      disabled={busy}
      onClick={() => onChange(!done)}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded-sm border-2 disabled:opacity-50',
        done?.byStaff ? 'border-danger' : 'border-line-strong',
        !activity.byHand && 'border-dashed',
        done && 'text-success',
        failed && 'text-danger',
      )}
    >
      {done ? <Icon name="check" size={20} /> : failed && <Icon name="x-mark" size={20} />}
    </button>
  )
}
