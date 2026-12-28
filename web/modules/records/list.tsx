import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { groupModeLabels } from '../../../shared/course.ts'
import { countEntries, entriesPerPage, isFile, keyOf, moreEntries, type RecordField } from '../../../shared/records.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, Checkbox, EmptyState, Input, Load, Pagination, SearchField, Select, useList } from '../../ui/index.ts'
import { EntryCard } from './entry.tsx'
import { act, Sorting, Toolbar } from './parts.tsx'

type Data = Answer['records']['list']
type Filters = Record<string, string>

/** The filters of the fields stand in the address as one text, because each database has other fields. */
function readFilters(text: string): Filters {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(text)).filter((one): one is [string, string] => typeof one[1] === 'string'))
  } catch {
    return {}
  }
}

export default function DatabaseHome({ activityId }: { activityId: number }) {
  const [list, setList] = useList({ search: '', sort: '', dir: '', waiting: '', filters: '', group: 0, page: 1 })
  const { search, sort, page, group } = list
  const filters = readFilters(list.filters)
  const waiting = list.waiting !== ''
  const data = useQuery(
    trpc.records.list.queryOptions({ activityId, search, sort, dir: (list.dir || null) as 'asc' | null, waiting, filters, group, page }, { placeholderData: keepPreviousData }),
  )
  return (
    <Load query={data}>
      {(data) =>
        data.fields.length === 0 ? <NoFields activityId={activityId} canSetUp={data.canSetUp} /> : <Entries {...{ activityId, data, search, waiting, filters, setList }} />
      }
    </Load>
  )
}

const NoFields = ({ activityId, canSetUp }: { activityId: number; canSetUp: boolean }) => (
  <Card>
    <EmptyState
      icon="circle-stack"
      title="This database has no fields yet"
      actions={
        canSetUp && (
          <>
            <Button variant="primary" to={`/activities/${activityId}/database/fields`}>
              Add fields
            </Button>
            <Button to={`/activities/${activityId}/database/presets`}>Use a preset</Button>
          </>
        )
      }
    >
      {canSetUp ? 'Choose what an entry consists of, or start from a preset.' : 'Your teacher is still setting it up.'}
    </EmptyState>
  </Card>
)

type Shown = {
  activityId: number
  data: Data
  search: string
  waiting: boolean
  filters: Filters
  setList: (change: { search?: string; sort?: string; dir?: string; waiting?: string; filters?: string; group?: number }) => void
}

function Entries({ activityId, data, search, waiting, filters, setList }: Shown) {
  const { entries, fields, staff, refusal, total } = data
  const [ticked, setTicked] = useState<number[]>([])
  // Only what is on the page now: nobody deletes an entry that they do not see.
  const chosen = ticked.filter((id) => entries.some((entry) => entry.id === id))
  const filtered = search !== '' || waiting || Object.keys(filters).length > 0

  return (
    <section aria-label="Entries" className="space-y-4">
      <Toolbar activityId={activityId} page={data} />
      {refusal && <Alert>{refusal}</Alert>}
      {data.missingToComplete > 0 && <Alert>{moreEntries(data.missingToComplete, 'complete this activity')}</Alert>}
      {data.missingToView > 0 && <Alert>{moreEntries(data.missingToView, 'see the entries of others')}</Alert>}
      <GroupMenu data={data} onChange={(group) => setList({ group })} />

      <Card className="space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <SearchField className="flex-1 basis-56" value={search} onChange={(search) => setList({ search })} />
          <Sorting
            label="Sort by"
            fields={fields}
            sort={{ value: data.sort, onChange: (sort: string) => setList({ sort }) }}
            dir={{ value: data.dir, onChange: (dir: string) => setList({ dir }) }}
          />
        </div>
        <FieldFilters fields={fields} filters={filters} onChange={(next) => setList({ filters: Object.keys(next).length > 0 ? JSON.stringify(next) : '' })} />
        {staff && (data.waiting > 0 || waiting) && (
          <Checkbox label={`Only entries that wait for approval (${data.waiting})`} value={waiting} onChange={(on: boolean) => setList({ waiting: on ? '1' : '' })} />
        )}
        {filtered && (
          <Button size="sm" onClick={() => setList({ search: '', waiting: '', filters: '' })}>
            Clear search
          </Button>
        )}
      </Card>

      <p role="status" className="text-sm text-muted">
        {countEntries(total)}
      </p>

      {entries.length === 0 ? (
        <Card>
          <EmptyState icon="circle-stack" title={filtered ? 'No entry matches your search' : 'No entries yet'} />
        </Card>
      ) : (
        <ul className="space-y-4">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3">
              {staff && (
                <Checkbox
                  className="mt-6"
                  label={`Select the entry of ${entry.author.name}`}
                  hideLabel
                  value={chosen.includes(entry.id)}
                  onChange={(on: boolean) => setTicked(on ? [...chosen, entry.id] : chosen.filter((id) => id !== entry.id))}
                />
              )}
              <div className="min-w-0 flex-1">
                <EntryCard activityId={activityId} page={data} entry={entry} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={data.page} perPage={entriesPerPage} total={total} />
      <Chosen activityId={activityId} ids={chosen} needsApproval={data.needsApproval} onClear={() => setTicked([])} />
    </section>
  )
}

function GroupMenu({ data: { menu, group, staff }, onChange }: { data: Data; onChange: (group: number) => void }) {
  if (!menu) return null
  // Without a group the page says already that nothing can be added.
  if (menu.groups.length === 0) return menu.mode === 'separate' && !staff ? <p className="text-muted">You are not in a group.</p> : null
  return (
    <Select
      className="max-w-xs"
      label={groupModeLabels[menu.mode]}
      empty={menu.everyone ? 'All participants' : 'All my groups'}
      options={menu.groups.map(({ id, name }) => ({ value: id, label: name }))}
      value={group}
      onChange={(group: number | null) => onChange(group ?? 0)}
    />
  )
}

function FieldFilters({ fields, filters, onChange }: { fields: RecordField[]; filters: Filters; onChange: (filters: Filters) => void }) {
  // Open when the address brings filters along. After that it is up to the reader.
  const [open] = useState(Object.keys(filters).length > 0)
  const bound = (key: string) => ({
    value: filters[key] ?? '',
    onChange: (value: string | null) => {
      const { [key]: _, ...others } = filters
      onChange(value ? { ...others, [key]: value } : others)
    },
  })
  return (
    <details open={open}>
      <summary className="cursor-pointer text-accent-content">Advanced search</summary>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {fields
          .filter((field) => !isFile(field))
          .map((field) => {
            const at = bound(keyOf(field))
            if (field.choices) return <Select key={field.id} label={field.name} empty="Any" options={field.choices.map((one) => ({ value: one, label: one }))} {...at} />
            if (field.type === 'date') return <Input key={field.id} type="date" label={field.name} {...at} />
            return (
              <div key={field.id} className="field">
                <span aria-hidden="true" className="field-label wrap-anywhere">
                  {field.name}
                </span>
                <SearchField className="w-full" label={field.name} placeholder="" {...at} />
              </div>
            )
          })}
      </div>
    </details>
  )
}

/** Stays in sight above the foot of the page. */
function Chosen({ activityId, ids, needsApproval, onClear }: { activityId: number; ids: number[]; needsApproval: boolean; onClear: () => void }) {
  const approve = useMutation(trpc.records.approve.mutationOptions(act('Entries approved.')))
  const remove = useMutation(trpc.records.remove.mutationOptions(act('Entries deleted.')))
  // Here and not around it: what was approved can leave the page before the answer clears the selection.
  if (ids.length === 0) return null
  return (
    <section aria-label="Selected entries" className="sticky bottom-20 z-10 flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface p-3 shadow-lg">
      <span role="status">{ids.length === 1 ? 'One entry selected' : `${ids.length} entries selected`}</span>
      {needsApproval && (
        <Button busy={approve.isPending} onClick={() => approve.mutate({ activityId, ids, on: true }, { onSuccess: onClear })}>
          Approve
        </Button>
      )}
      <Button variant="danger" busy={remove.isPending} confirm="Delete the selected entries?" onClick={() => remove.mutate({ activityId, ids }, { onSuccess: onClear })}>
        Delete
      </Button>
      <Button variant="ghost" onClick={onClear}>
        Clear selection
      </Button>
    </section>
  )
}
