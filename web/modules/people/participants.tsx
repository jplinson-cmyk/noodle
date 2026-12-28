import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useLocation } from 'react-router'
import { courseRoles, enrolmentMethods, enrolmentStates, inactivePeriods, type ParticipantFilters } from '../../../shared/people.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, activeHeader, api, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  confirm,
  cx,
  EmptyState,
  InitialsBar,
  Load,
  Modal,
  Pagination,
  SearchField,
  Select,
  SortHeader,
  Table,
  toast,
  useList,
} from '../../ui/index.ts'
import { EnrolDialog } from './enrol-dialog.tsx'
import { EditEnrolment, EditEnrolments, PersonGroups, SendMessage } from './enrolment-dialogs.tsx'
import { ParticipantRow } from './participant-row.tsx'
import { Chip, CourseHeader, people, tellSkipped } from './parts.tsx'

type Page = Answer['people']['participants']
export type Participant = Page['people'][number]
/** What stands over the page. of: the row it is about. */
export type Dialog = { what: 'enrol' | 'edit' | 'message' } | { what: 'enrolment' | 'groups'; of: Participant }

/** The names in the address are those of Noodle 1, so a link that somebody kept still works. */
const start = { search: '', show: '', status: '', method: '', group: '', inactive: 0, match: 'all', first: '', last: '' }
type Filters = { -readonly [Key in keyof typeof start]: (typeof start)[Key] }

export default function Participants() {
  const courseId = useNumber('course')
  const [list, setList] = useList({ ...start, sort: 'name', dir: 'asc', everyone: 0, page: 1 })
  // The server leaves out what makes no sense in an address.
  const filters = {
    search: list.search,
    role: list.show,
    status: list.status,
    method: list.method,
    group: list.group,
    inactive: list.inactive || null,
    match: list.match,
    first: list.first,
    last: list.last,
  } as ParticipantFilters
  const order = { sort: list.sort as 'name', dir: list.dir as 'asc', page: Math.max(1, list.page), everyone: list.everyone === 1 }
  const query = useQuery(trpc.people.participants.queryOptions({ courseId, ...filters, ...order }, { placeholderData: keepPreviousData }))
  useFrame({ courseId: query.data && courseId })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = () => setDialog(null)

  // Another page, order or filter: what was ticked is not on the screen any more.
  const { search: address } = useLocation()
  const [ticked, setTicked] = useState<{ ids: number[]; at: string }>({ ids: [], at: address })
  const ids = ticked.at === address ? ticked.ids : []
  const tick = (next: number[]) => setTicked({ ids: next, at: address })

  return (
    <Load query={query} whole>
      {(data) => {
        const { course, total, perPage, roles, staff } = data
        const filtered = Object.entries(start).some(([name, first]) => name !== 'match' && list[name as keyof Filters] !== first)
        const clear = () => setList(start)
        const enrol = roles.length > 0 && (
          <Button variant="primary" onClick={() => setDialog({ what: 'enrol' })}>
            Enrol users
          </Button>
        )
        return (
          <>
            <CourseHeader course={course} title="Participants" actions={enrol} />
            <div className="flex flex-col gap-4">
              <FilterPanel list={list} change={setList} clear={filtered ? clear : null} data={data} />
              <p role="status" className="font-semibold">
                {total === 0 ? 'No participants found' : total === 1 ? '1 participant found' : `${total} participants found`}
              </p>
              {data.people.length === 0 ? (
                <EmptyState icon="users" title="Nobody to show" actions={filtered && <Button onClick={clear}>Clear filters</Button>} />
              ) : (
                <>
                  {/* The rows of the list before stay on the screen while the next one loads. Ticks on them would count for people who are about to disappear. */}
                  <People data={data} loading={query.isPlaceholderData} list={list} change={setList} ticked={ids} tick={tick} open={setDialog} />
                  <div>
                    <Pagination page={order.page} perPage={perPage} total={total} />
                    {(order.everyone || total > perPage) && (
                      <Button size="sm" variant="ghost" className="mt-2" onClick={() => setList({ everyone: order.everyone ? 0 : 1 })}>
                        {order.everyone ? 'Show 20 per page' : total > 2000 ? 'Show 2000 per page' : `Show all ${total}`}
                      </Button>
                    )}
                  </div>
                  <div
                    className={cx(
                      'flex flex-wrap items-end justify-between gap-4',
                      ids.length > 0 && 'max-md:sticky max-md:bottom-0 max-md:z-10 max-md:border-t max-md:border-line max-md:bg-surface max-md:py-3',
                    )}
                  >
                    {staff && (
                      <WithTicked data={data} ids={ids} all={async () => tick(await api.people.matching.query({ courseId, ...filters }))} clear={() => tick([])} open={setDialog} />
                    )}
                    {enrol}
                  </div>
                </>
              )}
            </div>
            <Dialogs dialog={dialog} close={close} data={data} ids={ids} tick={tick} />
          </>
        )
      }}
    </Load>
  )
}

const remembered = 'participant-filters'

function FilterPanel({ list, change, clear, data: { staff, groups } }: { list: Filters; change: (next: Partial<Filters>) => void; clear: (() => void) | null; data: Page }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(remembered) === 'true'
    } catch {
      return false
    }
  })
  const flip = () => {
    setOpen(!open)
    try {
      localStorage.setItem(remembered, String(!open))
    } catch {
      // The browser blocks storage: the panel starts closed next time.
    }
  }
  const nameOf = (labels: Record<string, string>, key: string) => (Object.hasOwn(labels, key) ? labels[key] : undefined)
  const chips = (
    [
      ['show', nameOf(courseRoles, list.show)],
      ['status', staff && nameOf(enrolmentStates, list.status)],
      ['method', staff && nameOf(enrolmentMethods, list.method)],
      ['group', staff && (list.group === 'none' ? 'No group' : groups.find((group) => String(group.id) === list.group)?.name)],
      ['inactive', staff && inactivePeriods.includes(list.inactive) && `Inactive for ${days(list.inactive)}`],
    ] as [name: keyof Filters, label: string | false | undefined][]
  ).filter((chip): chip is [keyof Filters, string] => Boolean(chip[1]))
  const { guest: _, ...methods } = enrolmentMethods

  return (
    <>
      <Card className="flex flex-col gap-4">
        <search className="flex flex-wrap items-center gap-3">
          <Button icon="funnel" aria-expanded={open} aria-controls={remembered} onClick={flip}>
            Filters
            {chips.length > 0 && <Badge tone="info">{chips.length}</Badge>}
          </Button>
          <SearchField className="min-w-56 flex-1" placeholder={staff ? 'Name or email' : 'Name'} value={list.search} onChange={(search) => change({ search })} />
        </search>
        <div id={remembered} hidden={!open} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select label="Match" options={{ all: 'All of the following', any: 'Any of the following' }} value={list.match} onChange={(match: string) => change({ match })} />
          {staff && (
            <>
              <Select label="Status" options={{ '': 'Any status', ...enrolmentStates }} value={list.status} onChange={(status: string) => change({ status })} />
              <Select label="Enrolment method" options={{ '': 'Any method', ...methods }} value={list.method} onChange={(method: string) => change({ method })} />
              <Select
                label="Group"
                options={[{ value: '', label: 'Any group' }, { value: 'none', label: 'No group' }, ...groups.map(({ id, name }) => ({ value: String(id), label: name }))]}
                value={list.group}
                onChange={(group: string) => change({ group })}
              />
            </>
          )}
          <Select label="Role" options={{ '': 'Any role', ...courseRoles }} value={list.show} onChange={(show: string) => change({ show })} />
          {staff && (
            <Select
              label="Inactive for more than"
              options={[{ value: 0, label: 'Any time' }, ...inactivePeriods.map((value) => ({ value, label: days(value) }))]}
              value={list.inactive}
              onChange={(inactive: number) => change({ inactive })}
            />
          )}
        </div>
        {clear && (
          <div className="flex flex-wrap items-center gap-2">
            {chips.map(([name, label]) => (
              <Chip key={name} label={label} remove={`Remove the filter ${label}`} onRemove={() => change({ [name]: start[name] })} />
            ))}
            <Button size="sm" variant="ghost" onClick={clear}>
              Clear filters
            </Button>
          </div>
        )}
      </Card>
      {/* On a phone the letters fill half the screen, so they come with the filters. */}
      <div className={cx('flex flex-col gap-4', !open && !list.first && !list.last && 'max-md:hidden')}>
        <InitialsBar label="First name" value={list.first} onChange={(first) => change({ first })} />
        <InitialsBar label="Last name" value={list.last} onChange={(last) => change({ last })} />
      </div>
    </>
  )
}

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`)

function People({
  data: { course, people, staff, canEdit, groups },
  loading,
  list,
  change,
  ticked,
  tick,
  open,
}: {
  data: Page
  loading: boolean
  list: { sort: string; dir: string }
  change: (next: { sort: string; dir: string }) => void
  ticked: number[]
  tick: (ids: number[]) => void
  open: (dialog: Dialog) => void
}) {
  const here = people.map((person) => person.id)
  const count = here.filter((id) => ticked.includes(id)).length
  const set = new Set(ticked)
  return (
    <Table
      label="Participants"
      rows
      head={
        <tr className="max-md:flex max-md:flex-wrap max-md:items-center">
          {staff && (
            <th scope="col" className="w-10">
              <Checkbox
                hideLabel
                label="Select everyone on this page"
                disabled={loading}
                partly={count > 0 && count < here.length}
                value={count === here.length}
                onChange={(on: boolean) => tick(on ? here : [])}
              />
            </th>
          )}
          <SortHeader column="name" list={list} onChange={change}>
            Name
          </SortHeader>
          {staff && (
            <SortHeader column="email" list={list} onChange={change}>
              Email address
            </SortHeader>
          )}
          <th scope="col" className="max-md:hidden">
            Roles
          </th>
          <th scope="col" className="max-md:hidden">
            Groups
          </th>
          {staff && (
            <>
              <SortHeader column="last_accessed_at" list={list} onChange={change} className="md:min-w-36 md:whitespace-normal [&_button]:text-start">
                Last access to course
              </SortHeader>
              <th scope="col" className="max-md:hidden">
                Status
              </th>
            </>
          )}
        </tr>
      }
    >
      {people.map((person) => (
        <ParticipantRow
          key={person.id}
          person={person}
          courseId={course.id}
          loading={loading}
          ticked={set.has(person.id)}
          onTick={(on) => tick(on ? [...ticked, person.id] : ticked.filter((id) => id !== person.id))}
          changesGroups={canEdit && groups.length > 0}
          open={open}
        />
      ))}
    </Table>
  )
}

const downloads = { csv: 'Comma separated values (.csv)', xlsx: 'Microsoft Excel (.xlsx)', html: 'HTML table', json: 'JSON' }

/** What can be done with the ticked people. */
function WithTicked({
  data: { course, total, canEdit },
  ids,
  all,
  clear,
  open,
}: {
  data: Page
  ids: number[]
  all: () => Promise<void>
  clear: () => void
  open: (dialog: Dialog) => void
}) {
  const [busy, setBusy] = useState(false)
  const end = useMutation(
    trpc.people.endMany.mutationOptions({
      ...told,
      onSuccess: ({ done, skipped }) => {
        clear()
        toast(`People removed: ${done}. Their work and marks are kept.`, 'success')
        tellSkipped(skipped)
      },
    }),
  )
  /** One at a time, and with the reason when it does not work. */
  const wait = async (job: () => Promise<void>) => {
    setBusy(true)
    await job().catch((error) => toast(failure(error).message, 'danger'))
    setBusy(false)
  }
  const choose = async (what: string) => {
    if (what === 'message' || what === 'edit') return open({ what })
    if (what in downloads) return wait(() => download(course.id, course.code, what, ids))
    const sure = `Unenrol ${people(ids.length)}?\n\nThey lose access to ${course.title} and leave its groups. Their work and marks are kept.`
    if (what === 'remove' && (await confirm(sure, 'Unenrol'))) end.mutate({ courseId: course.id, ids })
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p role="status" className="text-sm empty:hidden">
        {ids.length > 0 && `${ids.length} selected`}
        {ids.length > 0 && ids.length < total && (
          <Button size="xs" variant="ghost" className="ms-2" busy={busy} onClick={() => wait(all)}>
            Select all {total} participants
          </Button>
        )}
      </p>
      <Select label="With selected users..." disabled={ids.length === 0 || busy || end.isPending} value="" onChange={choose} className="max-w-xs">
        <option value="">Choose...</option>
        <option value="message">Send a message</option>
        <optgroup label="Download table data as">
          {Object.entries(downloads).map(([format, label]) => (
            <option key={format} value={format}>
              {label}
            </option>
          ))}
        </optgroup>
        {canEdit && (
          <optgroup label="Enrolments">
            <option value="edit">Edit selected enrolments</option>
            <option value="remove">Delete selected enrolments</option>
          </optgroup>
        )}
      </Select>
    </div>
  )
}

/** An address has no room for the ids of a whole course, so the file comes as the answer to a POST. */
async function download(courseId: number, code: string, format: string, ids: number[]) {
  const answer = await fetch(`/api/courses/${courseId}/participants/${format}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...activeHeader() },
    body: JSON.stringify({ ids }),
  })
  if (!answer.ok) throw Object.assign(new Error((await answer.json().catch(() => null))?.message ?? 'The file could not be made. Try again.'), { status: answer.status })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await answer.blob())
  link.download = `${code} participants.${format}`
  link.click()
  // The browser needs the address for a moment to start the download.
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

function Dialogs({ dialog, close, data, ids, tick }: { dialog: Dialog | null; close: () => void; data: Page; ids: number[]; tick: (ids: number[]) => void }) {
  if (!dialog) return null
  const [title, size, inside] = insideOf(dialog, data, ids, close, tick)
  return (
    <Modal title={title} size={size} open onOpenChange={close}>
      {inside}
    </Modal>
  )
}

function insideOf(dialog: Dialog, { course, roles }: Page, ids: number[], close: () => void, tick: (ids: number[]) => void): [title: string, size: 'sm' | 'md' | 'lg', ReactNode] {
  const courseId = course.id
  // For what was done with the ticked people: it unticks them.
  const done = () => {
    tick([])
    close()
  }
  switch (dialog.what) {
    case 'enrol':
      return ['Enrol users', 'lg', <EnrolDialog key="enrol" courseId={courseId} roles={roles} hasStart={course.hasStart} close={close} />]
    case 'message':
      return [`Send a message to ${people(ids.length)}`, 'md', <SendMessage key="message" courseId={courseId} ids={ids} close={done} />]
    case 'edit':
      return [ids.length === 1 ? 'Edit 1 enrolment' : `Edit ${ids.length} enrolments`, 'md', <EditEnrolments key="edit" courseId={courseId} ids={ids} close={done} />]
    case 'enrolment': {
      const { id, name } = dialog.of
      const untick = () => tick(ids.filter((one) => one !== id))
      return [`Enrolment of ${name}`, 'md', <EditEnrolment key="one" courseId={courseId} id={id} title={course.title} close={close} removed={untick} />]
    }
    case 'groups':
      return [`Groups of ${dialog.of.name}`, 'sm', <PersonGroups key="groups" courseId={courseId} id={dialog.of.id} close={close} />]
  }
}
