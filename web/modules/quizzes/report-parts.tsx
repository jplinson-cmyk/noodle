import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { groupModeLabels } from '../../../shared/course.ts'
import { type AttemptFilter, attemptFilter, attemptStates, attemptWho, count, duration, gradingMethods, listSizes, points } from '../../../shared/quizzes.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import {
  Avatar,
  Button,
  Checkbox,
  CheckboxGroup,
  EmptyState,
  FormSection,
  Heading,
  InitialsBar,
  Menu,
  MenuItem,
  Select,
  SortHeader,
  TextLink,
  Time,
  useList,
} from '../../ui/index.ts'

export type Frame = Answer['quizzes']['frame']

const reports = { '': 'Grades', '/responses': 'Responses', '/statistics': 'Statistics', '/manual-grading': 'Manual grading' }

/** A page under Results: the title, the way to the other reports and the menu of groups. group: null for everyone. */
export function ReportPage({ report, children }: { report: keyof typeof reports; children: (page: { activityId: number; frame: Frame; group: number | null }) => ReactNode }) {
  const activityId = useNumber('activity')
  const query = useQuery(trpc.quizzes.frame.queryOptions({ activityId }))
  const [list, setList] = useList({ group: 0, page: 1 })
  return (
    <ActivityPage activityId={activityId} query={query} heading={reports[report]}>
      {(frame) => {
        // A group that is gone is no choice any more.
        const group = frame.groups?.choices.some((one) => one.id === list.group) ? list.group : null
        const results = `/activities/${activityId}/reports`
        const kept = group === null ? '' : `?group=${group}`
        return (
          <>
            <div className="mb-4">
              <Menu align="start" trigger={<Button iconEnd="chevron-down">Other reports</Button>}>
                {Object.entries(reports).map(([path, label]) => (
                  <MenuItem key={path} to={`${results}${path}${kept}`} current={path === report}>
                    {label}
                  </MenuItem>
                ))}
              </Menu>
            </div>
            <GroupMenu groups={frame.groups} value={group} onChange={(group) => setList({ group: group ?? 0 })} />
            {children({ activityId, frame, group })}
          </>
        )
      }}
    </ActivityPage>
  )
}

function GroupMenu({ groups, value, onChange }: { groups: Frame['groups']; value: number | null; onChange: (group: number | null) => void }) {
  if (!groups) return null
  if (groups.choices.length === 0) return groups.everyone ? null : <p className="mb-4 text-muted">You are not in a group.</p>
  return (
    <Select
      className="mb-4 max-w-xs"
      label={groupModeLabels[groups.mode]}
      empty={groups.everyone ? 'All participants' : 'All my groups'}
      options={groups.choices.map(({ id, name }) => ({ value: id, label: name }))}
      value={value}
      onChange={onChange}
    />
  )
}

// ---- Grades and Responses

type List = ReturnType<typeof useAttempts>['list']
type Change = ReturnType<typeof useAttempts>['change']

/** The filter of the address, in the words of the server. */
export function useAttempts(group: number | null) {
  const [list, change] = useList({ who: 'with', state: '', counted: 0, first: '', last: '', size: 30, sort: 'name', dir: 'asc', page: 1 })
  const { size, page, ...words } = list
  // A word that means nothing here falls back to the usual list.
  const filter: AttemptFilter = attemptFilter.safeParse({ ...words, counted: list.counted === 1, group }).data ?? { ...attemptFilter.parse({}), group }
  return { list, change, filter, size: listSizes.includes(size) ? size : 30, page: Math.max(1, page) }
}

export const columns = { email: 'Email address', state: 'State', started: 'Started on', completed: 'Completed on', duration: 'Time taken', grade: 'Grade' }

/** Which people, attempts and columns the table shows, how many there are, and the download. extra: columns of this report only. */
export function Filters({
  list,
  change,
  filter,
  frame,
  extra,
  shown,
  onShown,
  total,
  download,
}: {
  list: List
  change: Change
  filter: AttemptFilter
  frame: Frame
  extra: Record<string, string>
  shown: string[]
  onShown: (shown: string[]) => void
  total: number | undefined
  /** The address without the format. */
  download: string
}) {
  return (
    <>
      <FormSection title="What to include in the report">
        <div data-stacked className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select label="Attempts from" options={attemptWho} value={filter.who} onChange={(who: string) => change({ who })} />
          <Select
            label="Attempts that are"
            options={{ '': 'In any state', ...attemptStates }}
            disabled={filter.who === 'without'}
            value={filter.state}
            onChange={(state: string) => change({ state })}
          />
          <Select label="Attempts on each page" options={sizes(listSizes)} value={list.size} onChange={(size: number) => change({ size })} />
          {frame.method !== 'average' && (
            <Checkbox
              className="sm:col-span-2 lg:col-span-3"
              label={`Only the attempt that counts for each student (${gradingMethods[frame.method]})`}
              value={filter.counted}
              onChange={(on: boolean) => change({ counted: Number(on) })}
            />
          )}
        </div>
        <div data-stacked>
          <CheckboxGroup inline label="Columns to show" options={{ ...columns, ...extra }} value={shown} onChange={onShown} />
        </div>
      </FormSection>
      <div className="my-4 space-y-2">
        <InitialsBar label="First name" value={filter.first} onChange={(first) => change({ first })} />
        <InitialsBar label="Last name" value={filter.last} onChange={(last) => change({ last })} />
      </div>
      <div className="mb-3 flex min-h-10 flex-wrap items-center justify-between gap-3">
        <p role="status" className="font-semibold">
          {total === undefined ? '' : total === 0 ? 'Nothing to show' : count(total, 'row')}
        </p>
        {total !== undefined && total > 0 && <Download address={download} />}
      </div>
    </>
  )
}

export const sizes = (list: number[]) => list.map((size) => ({ value: size, label: String(size) }))

export const Download = ({ address }: { address: string }) => (
  <Menu
    trigger={
      <Button icon="arrow-down-tray" iconEnd="chevron-down">
        Download
      </Button>
    }
  >
    <MenuItem href={`${address}&format=csv`}>Comma separated values (.csv)</MenuItem>
    <MenuItem href={`${address}&format=xlsx`}>Microsoft Excel (.xlsx)</MenuItem>
  </Menu>
)

export function downloadOf(activityId: number, report: string, filter: AttemptFilter, more: Record<string, string> = {}): string {
  const words = Object.entries({ report, ...filter, counted: filter.counted ? '1' : '', group: filter.group ?? '', ...more }).filter(([, value]) => value !== '')
  return `/activities/${activityId}/reports/download?${new URLSearchParams(words.map(([name, value]) => [name, String(value)]))}`
}

export const NoAttempts = ({ filter: { who, state } }: { filter: AttemptFilter }) => (
  <EmptyState icon="clipboard-document-list" title="No attempts to show">
    {who === 'with' && state === '' ? 'Attempts appear here as soon as a student starts the quiz.' : 'Change what to include in the report to see others.'}
  </EmptyState>
)

type Row = Answer['quizzes']['grades']['rows'][number]

/** The headings of the columns that both tables have. */
export function PersonHead({ list, change, shown, frame }: { list: List; change: Change; shown: string[]; frame: Frame }) {
  const sort = (column: string, label: string) => (
    <SortHeader key={column} column={column} list={list} onChange={change}>
      {label}
    </SortHeader>
  )
  return (
    <>
      {sort('name', 'Name')}
      {Object.entries(columns)
        .filter(([column]) => shown.includes(column))
        .map(([column, label]) =>
          column === 'state' || column === 'duration' ? (
            <th key={column} scope="col">
              {label}
            </th>
          ) : (
            sort(column, column === 'grade' ? `Grade/${points(frame.maximum, frame.decimals.grade)}` : label)
          ),
        )}
    </>
  )
}

const none = '\u2013'

export function PersonCells({ row: { person, attempt }, shown, decimals }: { row: Pick<Row, 'person' | 'attempt'>; shown: string[]; decimals: number }) {
  const cells: Record<string, ReactNode> = {
    email: person.email,
    state: attempt ? attemptStates[attempt.state] : 'No attempt',
    started: attempt ? <Time value={attempt.started_at} /> : none,
    completed: attempt?.submitted_at ? <Time value={attempt.submitted_at} /> : none,
    duration: attempt?.seconds == null ? none : duration(attempt.seconds),
    grade: attempt?.grade == null ? attempt?.waits ? <span className="font-normal">Not yet graded</span> : none : points(attempt.grade, decimals),
  }
  return (
    <>
      <th scope="row">
        <span className="flex items-center gap-3">
          <Avatar {...person} />
          <span className="whitespace-nowrap">
            <span className="block">{person.name}</span>
            {attempt && (
              <TextLink to={`/attempts/${attempt.id}/review`} className="text-sm font-normal">
                Review attempt {attempt.number}
                <span className="sr-only"> of {person.name}</span>
              </TextLink>
            )}
          </span>
        </span>
      </th>
      {Object.keys(columns)
        .filter((column) => shown.includes(column))
        .map((column) => (
          <td key={column} className={column === 'grade' ? 'font-semibold whitespace-nowrap' : column === 'state' ? 'whitespace-nowrap' : undefined}>
            {cells[column]}
          </td>
        ))}
    </>
  )
}

/** A small bar chart. value: the length in words. length: percent. The words say everything the bars do. */
export const Bars = ({ heading, rows }: { heading: string; rows: { label: string; value: string; length: number }[] }) => (
  <section className="mt-6 max-w-2xl rounded-md border border-line bg-surface p-4" aria-label={heading}>
    <Heading level={3} className="mb-3">
      {heading}
    </Heading>
    <ul className="space-y-2">
      {rows.map(({ label, value, length }) => (
        <li key={label}>
          <div className="flex justify-between gap-4 text-sm">
            <span className="min-w-0 wrap-anywhere">{label}</span>
            <span className="shrink-0 tabular-nums">{value}</span>
          </div>
          <div className="mt-1 h-3 overflow-hidden rounded-sm bg-sunk-strong" aria-hidden="true">
            <div className="h-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, length))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  </section>
)
