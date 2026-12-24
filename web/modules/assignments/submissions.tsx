import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { FILTERS, type Filter, type sortColumns, WORKFLOW } from '../../../shared/assignments.ts'
import { groupModeLabels } from '../../../shared/course.ts'
import { upload } from '../../../shared/files.ts'
import { forInput } from '../../../shared/time.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useClock } from '../../app/start.ts'
import {
  Alert,
  Button,
  Card,
  DateTimeField,
  EmptyState,
  ErrorText,
  FileField,
  Form,
  InitialsBar,
  Menu,
  MenuItem,
  Modal,
  Pagination,
  Select,
  StickyFooter,
  Submit,
  Switch,
  Time,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { count, useUnsaved } from './parts.tsx'
import { SubmissionTable, type Typed } from './submission-table.tsx'

export type List = Answer['assignments']['list']
export type Row = List['rows'][number]
export type Scope = { activityId: number; group: number | null; left: boolean }

const sizes = { '10': 10, '20': 20, '50': 50, '100': 100, all: null } as const

/** Every student with the state of their work: to filter, to grade fast, and to change many at once. */
export default function Submissions() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({
    show: 'all',
    allocated: '',
    pictures: 1,
    active: 1,
    first: '',
    last: '',
    sort: 'name',
    dir: 'asc',
    perPage: '10',
    quick: 0,
    group: 0,
    page: 1,
  })
  const scope: Scope = { activityId, group: list.group || null, left: list.active === 0 }
  const page = useQuery(
    trpc.assignments.list.queryOptions(
      {
        ...scope,
        // The server takes the normal list for what it does not know.
        show: list.show as Filter,
        allocated: list.allocated,
        first: list.first,
        last: list.last,
        sort: list.sort as (typeof sortColumns)[number],
        dir: list.dir as 'asc' | 'desc',
        page: list.page || 1,
        perPage: sizes[(list.perPage in sizes ? list.perPage : '10') as keyof typeof sizes],
      },
      { placeholderData: keepPreviousData },
    ),
  )
  return (
    <ActivityPage activityId={activityId} query={page} heading="Submissions">
      {(data) => (
        <div className="space-y-4">
          <TopButtons scope={scope} list={data} />
          <Release activityId={activityId} list={data} />
          {data.groups.mode !== 'none' &&
            (data.groups.options.length > 0 ? (
              <Select
                className="max-w-xs"
                label={groupModeLabels[data.groups.mode]}
                empty={data.groups.everyone ? 'All participants' : 'All my groups'}
                options={data.groups.options.map(({ id, name }) => ({ value: id, label: name }))}
                value={scope.group}
                onChange={(group: number | null) => setList({ group: group ?? 0 })}
              />
            ) : (
              !data.groups.everyone && <p className="text-muted">You are not in a group.</p>
            ))}

          <div className="flex flex-wrap items-end gap-4">
            <Select
              className="w-60 max-w-full"
              label="Filter"
              options={data.filters.map((key) => ({ value: key, label: key === 'to_mark' ? `${FILTERS[key]} (${data.toMark})` : FILTERS[key] }))}
              value={list.show in FILTERS ? list.show : 'all'}
              onChange={(show: string) => setList({ show })}
            />
            {data.hasAllocation && (
              <Select
                className="w-48"
                label="Marker"
                empty="Everyone"
                options={[{ value: 'none', label: 'Nobody chosen' }, ...data.markers.map(({ id, name }) => ({ value: String(id), label: name }))]}
                value={list.allocated}
                onChange={(allocated: string | null) => setList({ allocated: allocated ?? '' })}
              />
            )}
            <Select
              className="w-36"
              label="Students per page"
              options={['10', '20', '50', '100', 'all'].map((size) => ({ value: size, label: size === 'all' ? 'All' : size }))}
              value={list.perPage in sizes ? list.perPage : '10'}
              onChange={(perPage: string) => setList({ perPage })}
            />
            {!data.quickOff && <Switch label="Quick grading" value={list.quick === 1} onChange={(on: boolean) => setList({ quick: on ? 1 : 0, page: list.page })} />}
            <Switch label="Only active enrolments" value={list.active === 1} onChange={(on: boolean) => setList({ active: on ? 1 : 0 })} />
            {!data.hidesNames && <Switch label="Pictures" value={list.pictures === 1} onChange={(on: boolean) => setList({ pictures: on ? 1 : 0, page: list.page })} />}
          </div>
          {data.quickOff && <p className="text-sm text-muted">Quick grading is off because this assignment uses a rubric or marking guide.</p>}

          {!data.hidesNames && (
            <>
              <InitialsBar label="First name" value={list.first} onChange={(first) => setList({ first })} />
              <InitialsBar label="Last name" value={list.last} onChange={(last) => setList({ last })} />
            </>
          )}

          {data.total === 0 ? (
            <EmptyState
              icon="clipboard-document-check"
              title={data.students === 0 ? 'No students in this course yet' : list.show === 'to_mark' ? 'Nothing needs marking' : 'Nobody matches'}
            />
          ) : (
            <Work
              // Rows were numbers and are people once the names are known, and another group has other rows.
              key={`${data.hidesNames} ${list.group} ${list.quick}`}
              scope={scope}
              data={data}
              refresh={async () => (await page.refetch()).data}
              quick={list.quick === 1 && !data.quickOff}
              pictures={list.pictures === 1 && !data.hidesNames}
              sort={list}
              onSort={setList}
            />
          )}
        </div>
      )}
    </ActivityPage>
  )
}

/** What there is to do for all of them. */
function TopButtons({ scope, list }: { scope: Scope; list: List }) {
  const [open, setOpen] = useState<'worksheet' | 'reveal' | null>(null)
  const change = useChange()
  const at = `/activities/${scope.activityId}`
  const address = (path: string, extra: Record<string, string> = {}) =>
    `${at}/submissions/${path}?${new URLSearchParams({ ...extra, ...(scope.group ? { group: String(scope.group) } : {}), ...(scope.left ? { left: '1' } : {}) })}`
  const close = () => setOpen(null)
  if (list.students === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {list.next !== null && (
        <Button variant="primary" to={`${at}/grader/${list.next}`}>
          Grade
        </Button>
      )}
      <Menu align="start" trigger={<Button iconEnd="chevron-down">Actions</Button>}>
        {list.hasSent && (
          <MenuItem icon="arrow-down-tray" href={address('download')}>
            Download all submissions
          </MenuItem>
        )}
        <MenuItem icon="arrow-down-tray" href={address('download', { feedback: '1' })}>
          Download feedback files and grades
        </MenuItem>
        {list.hasWorksheet && (
          <MenuItem icon="table-cells" href={address('worksheet')}>
            Download grading worksheet
          </MenuItem>
        )}
        {list.hasWorksheet && !list.quickOff && (
          <MenuItem icon="arrow-up-tray" onSelect={() => setOpen('worksheet')}>
            Upload grading worksheet
          </MenuItem>
        )}
        <MenuItem icon="lock-closed" confirm="Stop every student here from changing their work?" onSelect={() => change.mutate({ ...scope, keys: null, action: { do: 'lock' } })}>
          Lock all submissions
        </MenuItem>
        <MenuItem icon="lock-open" confirm="Let every student here change their work again?" onSelect={() => change.mutate({ ...scope, keys: null, action: { do: 'unlock' } })}>
          Unlock all submissions
        </MenuItem>
        {list.teaches && list.hidesNames && (
          <MenuItem icon="eye" onSelect={() => setOpen('reveal')}>
            Reveal student names
          </MenuItem>
        )}
      </Menu>
      <Modal title="Upload grading worksheet" size="sm" open={open === 'worksheet'} onOpenChange={close}>
        <Worksheet scope={scope} close={close} />
      </Modal>
      <Modal title="Reveal student names?" size="sm" open={open === 'reveal'} onOpenChange={close}>
        <Reveal activityId={scope.activityId} close={close} />
      </Modal>
    </div>
  )
}

/** Lock, unlock, back to draft, marking state or marker, for some rows or all. */
export function useChange(done?: () => void) {
  return useMutation(
    trpc.assignments.change.mutationOptions({
      ...told,
      onSuccess: ({ done: changed, count }) => {
        if (changed === count) toast('Changes saved.', 'success')
        else toast(`Changed ${changed} of ${count}. The others could not be changed.`, 'info')
        done?.()
      },
    }),
  )
}

function Reveal({ activityId, close }: { activityId: number; close: () => void }) {
  const reveal = useMutation(
    trpc.assignments.revealNames.mutationOptions({
      ...told,
      onSuccess: () => {
        toast('Names are visible now.', 'success')
        close()
      },
    }),
  )
  return (
    <div className="space-y-6">
      <p>All staff will see whose work this is, and saved marks go to the gradebook. You cannot hide the names again.</p>
      <Button variant="primary" busy={reveal.isPending} onClick={() => reveal.mutate({ activityId })}>
        Reveal names
      </Button>
    </div>
  )
}

const gradesSaved = (saved: number) => (saved === 0 ? 'No grades were changed.' : `${count(saved, 'grade was', 'grades were')} saved.`)
const rowsWrong = (wrong: number) => (wrong === 0 ? '' : ` ${count(wrong, 'row has', 'rows have')} a problem.`)

const worksheet = z.object({ worksheet: upload.nullable().refine((file) => file !== null, 'Choose a file.') })

function Worksheet({ scope, close }: { scope: Scope; close: () => void }) {
  const [wrong, setWrong] = useState<string[]>([])
  const form = useForm(worksheet, trpc.assignments.importWorksheet.mutationOptions(), {
    values: { worksheet: null },
    input: (values) => ({ ...scope, upload: values.worksheet ?? '' }),
    done: ({ saved, errors, more }) => {
      const problems = errors.length + more
      toast(gradesSaved(saved) + rowsWrong(problems), problems ? 'info' : 'success')
      form.reset()
      setWrong(more > 0 ? [...errors, `And ${more} more.`] : errors)
      if (problems === 0) close()
    },
  })
  return (
    <Form form={form}>
      <p>Only the Grade and Feedback comments columns are read. Rows you did not change are skipped.</p>
      {wrong.length > 0 && (
        <Alert tone="danger" role="alert">
          {wrong.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </Alert>
      )}
      <FileField label="CSV file" accept=".csv,text/csv" description="The worksheet you downloaded here, saved as CSV." {...form.field('worksheet')} />
      <div>
        <Submit>Save grades</Submit>
      </div>
    </Form>
  )
}

/** Who sees the marks now, and for a teacher the button that shows them. */
function Release({ activityId, list: { hidesNames, hasWorkflow, isReleased, waiting, teaches } }: { activityId: number; list: List }) {
  const release = useMutation(trpc.assignments.release.mutationOptions({ ...told, onSuccess: () => toast('Marks released.', 'success') }))
  if (hidesNames || hasWorkflow || isReleased) {
    return (
      <Card>
        {hidesNames
          ? 'Students are shown as numbers. Marks reach them after a teacher reveals the names.'
          : hasWorkflow
            ? 'A student sees a mark once its marking state is Released.'
            : 'Marks are released. Students see each new mark as soon as it is saved.'}
      </Card>
    )
  }
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4">
      <p>{waiting === 0 ? 'Marks are hidden from students until they are released.' : `${count(waiting, 'mark is', 'marks are')} saved and hidden from students.`}</p>
      {teaches && (
        <Modal title="Release marks?" size="sm" trigger={<Button>Release marks</Button>}>
          {(close) => (
            <div className="space-y-6">
              <p>
                {waiting === 0
                  ? 'No marks are saved yet. Each mark you save from now on will show at once.'
                  : waiting === 1
                    ? '1 student will see their mark and feedback and be told about it.'
                    : `${waiting} students will see their mark and feedback and be told about it.`}
              </p>
              <Button variant="primary" busy={release.isPending} onClick={() => release.mutate({ activityId }, { onSuccess: close })}>
                Release marks
              </Button>
            </div>
          )}
        </Modal>
      )}
    </Card>
  )
}

/** The rows, what is chosen or typed in them, and the bar at the bottom that sends it. */
function Work({
  scope,
  data,
  refresh,
  quick,
  pictures,
  sort,
  onSort,
}: {
  scope: Scope
  data: List
  refresh: () => Promise<List | undefined>
  quick: boolean
  pictures: boolean
  sort: { sort: string; dir: string }
  onSort: (change: { sort: string; dir: string }) => void
}) {
  const [ticked, setTicked] = useState<string[]>([])
  const [extending, setExtending] = useState<Row[]>([])
  const [typed, setTyped] = useState<Record<string, Typed>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  // What is not on the page any more must not be changed by "Go".
  const chosen = data.rows.filter((row) => ticked.includes(row.key))
  useUnsaved(Object.keys(typed).length > 0)

  const save = useMutation(
    trpc.assignments.saveQuick.mutationOptions({
      ...told,
      onSuccess: async ({ saved, errors: wrong }) => {
        const problems = Object.keys(wrong).length
        const now = await refresh()
        // Refused rows keep what was typed, but count as read now, so saving again works.
        setTyped((all) =>
          Object.fromEntries(
            Object.keys(wrong).flatMap((key) => (all[key] ? [[key, { ...all[key], print: now?.rows.find((row) => row.key === key)?.print ?? all[key].print }]] : [])),
          ),
        )
        setErrors(wrong)
        toast(gradesSaved(saved) + rowsWrong(problems), problems ? 'info' : 'success')
      },
    }),
  )
  const type = (row: Row, cells: Partial<Typed>) => {
    setTyped((all) => ({ ...all, [row.key]: { points: row.points === null ? '' : String(row.points), feedback: row.feedback, print: row.print, ...all[row.key], ...cells } }))
    setErrors(({ [row.key]: _, ...others }) => others)
  }

  return (
    <>
      <div>
        <SubmissionTable
          scope={scope}
          list={data}
          pictures={pictures}
          sort={sort}
          onSort={onSort}
          ticked={chosen.map((row) => row.key)}
          onTick={setTicked}
          onExtend={(row) => setExtending([row])}
          quick={quick ? { typed, errors, type } : null}
        />
        <Pagination page={data.page} perPage={data.perPage} total={data.total} />
      </div>
      <StickyFooter>
        <div className="flex w-full flex-wrap items-end gap-3 py-3">
          <p role="status" className="self-center text-sm">
            {chosen.length === 0 ? 'Nobody selected' : `${chosen.length} selected`}
          </p>
          <WithSelected scope={scope} list={data} chosen={chosen} done={() => setTicked([])} extend={() => setExtending(chosen)} />
          {chosen.length > 0 && data.hasSent && (
            <Button
              icon="arrow-down-tray"
              href={`/activities/${scope.activityId}/submissions/download?${new URLSearchParams({ only: chosen.map((row) => row.key).join(','), ...(scope.left ? { left: '1' } : {}) })}`}
            >
              Download selected
            </Button>
          )}
          {quick && (
            <Button variant="primary" className="ms-auto" busy={save.isPending} onClick={() => save.mutate({ ...scope, typed })}>
              Save all quick grading changes
            </Button>
          )}
        </div>
      </StickyFooter>
      <Modal title="Grant extension" size="sm" open={extending.length > 0} onOpenChange={() => setExtending([])}>
        <Extension
          scope={scope}
          rows={extending}
          deadline={data.deadline}
          done={() => {
            setExtending([])
            setTicked([])
          }}
        />
      </Modal>
    </>
  )
}

function WithSelected({ scope, list, chosen, done, extend }: { scope: Scope; list: List; chosen: Row[]; done: () => void; extend: () => void }) {
  const [act, setAct] = useState('')
  const [error, setError] = useState('')
  const change = useChange(() => {
    setAct('')
    done()
  })
  const go = () => {
    const [what, which = ''] = act.split(':')
    if (what === 'extend') return extend()
    const action =
      what === 'state'
        ? { do: 'state' as const, state: which as keyof typeof WORKFLOW }
        : what === 'marker'
          ? { do: 'marker' as const, markerId: Number(which) || null }
          : { do: what as 'lock' | 'unlock' | 'draft' }
    change.mutate({ ...scope, keys: chosen.map((row) => row.key), action })
  }
  // Both are said here, before a question that would make no sense.
  const missing = act === '' ? 'Choose what to do.' : chosen.length === 0 ? 'Select at least one student.' : ''
  return (
    <div>
      <div className="flex flex-wrap items-end gap-2">
        <Select
          label="With selected students"
          hideLabel
          className="w-64 max-w-full"
          empty="With selected..."
          value={act}
          onChange={(value: string | null) => {
            setAct(value ?? '')
            setError('')
          }}
        >
          <option value="lock">Prevent changes</option>
          <option value="unlock">Allow changes</option>
          {!list.hidesNames && <option value="extend">Grant extension</option>}
          <option value="draft">Revert to draft</option>
          {list.states.length > 0 && (
            <optgroup label="Set marking state">
              {list.states.map((state) => (
                <option key={state} value={`state:${state}`}>
                  {WORKFLOW[state]}
                </option>
              ))}
            </optgroup>
          )}
          {list.hasAllocation && list.teaches && (
            <optgroup label="Set marker">
              <option value="marker:0">Nobody</option>
              {list.markers.map(({ id, name }) => (
                <option key={id} value={`marker:${id}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        <Button busy={change.isPending} confirm={missing || act === 'extend' ? undefined : 'Change every selected student?'} onClick={() => (missing ? setError(missing) : go())}>
          Go
        </Button>
      </div>
      <div role="alert">
        <ErrorText className="mt-1">{error}</ErrorText>
      </div>
    </div>
  )
}

const newDeadline = z.object({ until: z.string().nullable() })

function Extension({ scope, rows, deadline, done }: { scope: Scope; rows: Row[]; deadline: List['deadline']; done: () => void }) {
  const { zone } = useClock()
  const until = rows.length === 1 ? rows[0]?.extendedUntil : null
  const form = useForm(newDeadline, trpc.assignments.extend.mutationOptions(), {
    values: { until: until ? forInput(until, zone) : null },
    input: (values) => ({ ...scope, keys: rows.map((row) => row.key), ...values }),
    done: ({ isSet }) => {
      toast(isSet ? 'Extension saved.' : 'Extension removed.', 'success')
      done()
    },
  })
  return (
    <Form form={form}>
      <p>{rows.map((row) => row.name).join(', ')}</p>
      <p className="text-muted">
        Normal deadline: <Time value={deadline} />
      </p>
      <DateTimeField label="Extension due date" description="Leave empty to use the normal deadline." {...form.field('until')} />
      <div>
        <Submit />
      </div>
    </Form>
  )
}
