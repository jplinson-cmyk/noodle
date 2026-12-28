import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { accountStates, awayFilters, type BulkAction, messageForm, people, siteRoles, toCohortForm, type UserFilters, type userSorts } from '../../../shared/directory.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { usePerson } from '../../app/start.ts'
import {
  Button,
  Checkbox,
  EmptyState,
  FieldGroup,
  Form,
  Input,
  Load,
  Menu,
  MenuItem,
  MenuSeparator,
  Modal,
  PageHeader,
  Pagination,
  SearchField,
  Select,
  SortHeader,
  StickyFooter,
  Table,
  Textarea,
  TextLink,
  Time,
  toast,
  useForm,
  useList,
} from '../../ui/index.ts'
import { AccountState, crumbs, EraseModal, FormButtons, saveCsv, useAccountActions } from './parts.tsx'

type List = Answer['directory']['users']['list']
type Person = List['people'][number]

const start = { q: '', status: '', role: '', cohort: 0, away: '', sort: 'name', dir: 'asc', page: 1 }

export default function Users() {
  const [list, setList] = useList(start)
  // The server takes no filter for what it does not know.
  const filters = {
    q: list.q.slice(0, 100),
    status: (list.status || null) as UserFilters['status'],
    role: (list.role || null) as UserFilters['role'],
    cohort: list.cohort || null,
    away: (list.away || null) as UserFilters['away'],
  }
  const users = useQuery(
    trpc.directory.users.list.queryOptions(
      { ...filters, sort: list.sort as (typeof userSorts)[number], dir: list.dir as 'asc' | 'desc', page: list.page || 1 },
      { placeholderData: keepPreviousData },
    ),
  )
  const filtered = Object.values(filters).some(Boolean)

  return (
    <Load query={users} whole>
      {(data) => (
        <>
          <PageHeader
            title="Browse list of users"
            breadcrumbs={crumbs('Users', { label: 'Browse list of users' })}
            actions={
              <>
                <Button icon="arrow-up-tray" to="/admin/users/upload">
                  Upload users
                </Button>
                <Button variant="primary" icon="user-plus" to="/admin/users/create">
                  Add a new user
                </Button>
              </>
            }
          >
            {data.total === 0 ? 'No people' : people(data.total)}
          </PageHeader>

          <search aria-label="Filters" className="mb-4 grid items-end gap-4 rounded-md border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3">
            <FieldGroup label="Name or email">
              <SearchField label="Name or email" placeholder="" value={list.q} onChange={(q) => setList({ q })} className="w-full" />
            </FieldGroup>
            <Select label="Show" options={accountStates} empty="Everyone" value={filters.status} onChange={(status) => setList({ status: status ?? '' })} />
            <Select label="Site role" options={siteRoles} empty="Any" value={filters.role} onChange={(role) => setList({ role: role ?? '' })} />
            <Select
              label="Cohort"
              options={data.cohorts.map(({ id, name }) => ({ value: id, label: name }))}
              empty="Any"
              value={filters.cohort}
              onChange={(cohort) => setList({ cohort: cohort ?? 0 })}
            />
            <Select label="Last access" options={awayFilters} empty="Any time" value={filters.away} onChange={(away) => setList({ away: away ?? '' })} />
            <Button disabled={!filtered} onClick={() => setList({ q: '', status: '', role: '', cohort: 0, away: '' })}>
              Clear filters
            </Button>
          </search>
          <p className="sr-only" role="status">
            {data.total === 0 ? 'No people' : people(data.total)} found
          </p>

          {data.total === 0 ? (
            <EmptyState icon="users" title="No one matches">
              Try a different name, email or filter.
            </EmptyState>
          ) : (
            // Who was ticked under other filters must not be changed along with these.
            <People key={JSON.stringify(filters)} data={data} filters={filters} list={list} setList={setList} />
          )}
        </>
      )}
    </Load>
  )
}

type Sorting = { sort: string; dir: string }

function People({ data, filters, list, setList }: { data: List; filters: UserFilters; list: typeof start; setList: (change: Partial<Sorting>) => void }) {
  const { isAdmin, id: me } = usePerson()
  const [ticked, setTicked] = useState<number[]>([])
  const [erasing, setErasing] = useState<Person | null>(null)
  const actions = useAccountActions()
  const everybody = useMutation(trpc.directory.users.ids.mutationOptions({ ...told, onSuccess: setTicked }))
  const tick = (ids: number[], on: boolean) => setTicked((now) => (on ? [...new Set([...now, ...ids])] : now.filter((id) => !ids.includes(id))))

  return (
    <>
      <Table
        label="Users"
        head={
          <>
            <th scope="col">
              <span className="sr-only">Select</span>
            </th>
            <SortHeader column="name" list={list} onChange={setList}>
              Name
            </SortHeader>
            <SortHeader column="email" list={list} onChange={setList} className="max-sm:hidden">
              Email address
            </SortHeader>
            <SortHeader column="last_access_at" list={list} onChange={setList} className="max-sm:hidden">
              Last access
            </SortHeader>
            <th scope="col" className="max-lg:hidden">
              Cohorts
            </th>
            <th scope="col" className="max-sm:hidden">
              Site role
            </th>
            <th scope="col" className="max-sm:hidden">
              Status
            </th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </>
        }
      >
        {data.people.map((person) => (
          <tr key={person.id}>
            <td className="w-px">
              <Checkbox label={`Select ${person.name}`} hideLabel value={ticked.includes(person.id)} onChange={(on) => tick([person.id], on)} />
            </td>
            <th scope="row">
              <TextLink to={`/admin/users/${person.id}`}>{person.name}</TextLink>{' '}
              <span className="font-normal sm:hidden">
                <AccountState state={person.state} />
              </span>
              <span className="block text-sm font-normal wrap-anywhere text-muted sm:hidden">{person.email}</span>
            </th>
            <td className="wrap-anywhere max-sm:hidden">{person.email}</td>
            <td className="max-sm:hidden">{person.last_access_at ? <Time value={person.last_access_at} /> : 'Never'}</td>
            <td className="max-lg:hidden">{person.cohorts.join(', ')}</td>
            <td className="max-sm:hidden">{siteRoles[person.site_role]}</td>
            <td className="max-sm:hidden">
              <AccountState state={person.state} />
            </td>
            <td className="w-px">
              {/* The server checks every action again. This only leaves out what would be refused. */}
              {isAdmin && person.id !== me && <RowMenu person={person} actions={actions} onErase={() => setErasing(person)} />}
            </td>
          </tr>
        ))}
      </Table>
      <Pagination page={list.page} perPage={data.perPage} total={data.total} />

      <StickyFooter>
        <div className="flex w-full flex-wrap items-center gap-2 py-2">
          <span role="status">{ticked.length} selected</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              tick(
                data.people.map((person) => person.id),
                true,
              )
            }
          >
            Select this page
          </Button>
          {data.total > data.perPage && (
            <Button size="sm" variant="ghost" busy={everybody.isPending} onClick={() => everybody.mutate(filters)}>
              Select all {data.total}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setTicked([])}>
            Clear
          </Button>
          <WithSelected ticked={ticked} clear={() => setTicked([])} cohorts={data.cohorts} />
        </div>
      </StickyFooter>

      <EraseModal
        title={`Delete ${erasing?.name}?`}
        open={erasing !== null}
        close={() => setErasing(null)}
        busy={actions.erase.isPending}
        onErase={() => {
          if (!erasing) return
          const { id } = erasing
          actions.erase.mutate(
            { userId: id },
            {
              onSuccess: () => {
                toast('Account deleted.', 'success')
                tick([id], false)
                setErasing(null)
              },
            },
          )
        }}
      >
        <p>The name, email address and sign-in details are removed for good. Submitted work, marks and posts stay, without a name. This cannot be undone.</p>
      </EraseModal>
    </>
  )
}

function RowMenu({ person: { id, name, email, state }, actions, onErase }: { person: Person; actions: ReturnType<typeof useAccountActions>; onErase: () => void }) {
  const userId = { userId: id }
  return (
    <Menu trigger={<Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={`Actions for ${name}`} />}>
      <MenuItem icon="pencil-square" to={`/admin/users/${id}`}>
        Edit
      </MenuItem>
      {state === 'suspended' ? (
        <MenuItem icon="lock-open" onSelect={() => actions.reinstate.mutate(userId)}>
          Let them back in
        </MenuItem>
      ) : (
        <>
          <MenuItem icon="envelope" onSelect={() => actions.passwordLink.mutate(userId, { onSuccess: () => toast(`Link sent to ${email}.`, 'success') })}>
            {state === 'active' ? 'Send a password reset link' : 'Send a new invitation'}
          </MenuItem>
          <MenuItem icon="no-symbol" confirm={`Suspend ${name}?`} onSelect={() => actions.suspend.mutate(userId)}>
            Suspend
          </MenuItem>
        </>
      )}
      <MenuItem icon="trash" danger onSelect={onErase}>
        Delete
      </MenuItem>
    </Menu>
  )
}

function WithSelected({ ticked, clear, cohorts }: { ticked: number[]; clear: () => void; cohorts: List['cohorts'] }) {
  const { isAdmin } = usePerson()
  const [open, setOpen] = useState<'message' | 'cohort' | 'erase' | null>(null)
  const close = () => setOpen(null)
  /** The server says how many it was. */
  const done = (text: string) => {
    toast(text, 'success')
    clear()
    close()
  }
  const { users } = trpc.directory
  const change = useMutation(users.changeMany.mutationOptions({ ...told, onSuccess: done }))
  const download = useMutation(users.download.mutationOptions({ ...told, onSuccess: (text) => saveCsv('users.csv', text) }))
  const act = (action: BulkAction) => change.mutate({ people: ticked, action })

  return (
    <>
      <Menu
        side="top"
        trigger={
          <Button className="sm:ms-auto" iconEnd="chevron-up" disabled={ticked.length === 0} busy={change.isPending || download.isPending}>
            With selected people
          </Button>
        }
      >
        <MenuItem icon="envelope" onSelect={() => setOpen('message')}>
          Send a message
        </MenuItem>
        {cohorts.length > 0 && (
          <MenuItem icon="user-group" onSelect={() => setOpen('cohort')}>
            Add to a cohort
          </MenuItem>
        )}
        <MenuItem icon="arrow-down-tray" onSelect={() => download.mutate({ people: ticked })}>
          Download as CSV
        </MenuItem>
        {isAdmin && (
          <>
            <MenuSeparator />
            <MenuItem
              icon="key"
              confirm="Ask these people to choose a new password? This signs nobody out. If a stranger may know a password, send that person a reset link instead."
              onSelect={() => act('force')}
            >
              Force a password change
            </MenuItem>
            <MenuItem icon="no-symbol" confirm="Suspend these people?" onSelect={() => act('suspend')}>
              Suspend
            </MenuItem>
            <MenuItem icon="lock-open" onSelect={() => act('reinstate')}>
              Let them back in
            </MenuItem>
            <MenuItem icon="trash" danger onSelect={() => setOpen('erase')}>
              Delete
            </MenuItem>
          </>
        )}
      </Menu>
      <Modal title="Send a message" description="Goes by email and as a notification. Suspended people are left out." size="sm" open={open === 'message'} onOpenChange={close}>
        <Message ticked={ticked} done={done} />
      </Modal>
      <Modal title="Add to a cohort" size="sm" open={open === 'cohort'} onOpenChange={close}>
        <ToCohort ticked={ticked} cohorts={cohorts} done={done} />
      </Modal>
      <EraseModal title="Delete accounts?" keep="Keep accounts" open={open === 'erase'} close={close} busy={change.isPending} onErase={() => act('erase')}>
        <p>
          Accounts to delete: <strong>{ticked.length}</strong>
        </p>
        <p>Names, email addresses and sign-in details are removed for good. Submitted work, marks and posts stay, without a name. This cannot be undone.</p>
      </EraseModal>
    </>
  )
}

function Message({ ticked, done }: { ticked: number[]; done: (text: string) => void }) {
  const form = useForm(messageForm, trpc.directory.users.message.mutationOptions(), {
    values: { subject: '', text: '' },
    input: (values) => ({ ...values, people: ticked }),
    done,
  })
  return (
    <Form form={form} className="flex flex-col gap-4">
      <Input label="Subject" required maxLength={150} {...form.field('subject')} />
      <Textarea label="Message" rows={6} required maxLength={5000} {...form.field('text')} />
      <FormButtons>Send</FormButtons>
    </Form>
  )
}

function ToCohort({ ticked, cohorts, done }: { ticked: number[]; cohorts: List['cohorts']; done: (text: string) => void }) {
  const form = useForm(toCohortForm, trpc.directory.users.toCohort.mutationOptions(), {
    // Nothing chosen yet, which the form refuses.
    values: { cohort_id: null as unknown as number },
    input: (values) => ({ ...values, people: ticked }),
    done,
  })
  return (
    <Form form={form} className="flex flex-col gap-4">
      <Select label="Cohort" required empty="Choose" options={cohorts.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('cohort_id')} />
      <FormButtons>Add</FormButtons>
    </Form>
  )
}
