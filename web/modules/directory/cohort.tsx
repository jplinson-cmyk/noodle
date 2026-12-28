import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { people } from '../../../shared/directory.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Card, Checkbox, Heading, type IconName, Load, PageHeader, Pagination, SearchField, toast, useList } from '../../ui/index.ts'
import { crumbs } from './parts.tsx'

/** Who is in a cohort, and who could be. */
export default function Cohort() {
  const cohortId = useNumber('cohort')
  const [list, setList] = useList({ searchIn: '', searchOut: '', in: 1, out: 1 })
  const members = useQuery(
    trpc.directory.cohorts.members.queryOptions(
      { cohortId, searchIn: list.searchIn.slice(0, 100), searchOut: list.searchOut.slice(0, 100), in: list.in || 1, out: list.out || 1 },
      { placeholderData: keepPreviousData },
    ),
  )
  const { cohorts } = trpc.directory
  const add = useMutation(cohorts.add.mutationOptions({ ...told, onSuccess: (count) => toast(`${people(count)} added.`, 'success') }))
  const take = useMutation(cohorts.take.mutationOptions({ ...told, onSuccess: (count) => toast(`${people(count)} removed.`, 'success') }))
  return (
    <Load query={members} whole>
      {({ name, description, inside, outside }) => (
        <>
          <PageHeader title={`Members of ${name}`} breadcrumbs={crumbs('Users', { label: 'Cohorts', to: '/admin/cohorts' }, { label: name })}>
            {description}
          </PageHeader>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <People
              title="Current users"
              list={inside}
              page="in"
              at={list.in}
              search={list.searchIn}
              onSearch={(searchIn) => setList({ searchIn, in: 1 })}
              empty="Nobody here."
              act="Remove"
              icon="minus"
              busy={take.isPending}
              onAct={(people, done) => take.mutate({ cohortId, people }, { onSuccess: done })}
            />
            <People
              title="Potential users"
              list={outside}
              page="out"
              at={list.out}
              search={list.searchOut}
              onSearch={(searchOut) => setList({ searchOut, out: 1 })}
              empty="Nobody else matches."
              act="Add"
              icon="plus"
              busy={add.isPending}
              onAct={(people, done) => add.mutate({ cohortId, people }, { onSuccess: done })}
            />
          </div>
        </>
      )}
    </Load>
  )
}

function People({
  title,
  list,
  page,
  at,
  search,
  onSearch,
  empty,
  act,
  icon,
  busy,
  onAct,
}: {
  title: string
  list: Answer['directory']['cohorts']['members']['inside']
  /** The name of its page in the address, because there are two lists. */
  page: string
  at: number
  search: string
  onSearch: (text: string) => void
  empty: string
  act: string
  icon: IconName
  busy: boolean
  onAct: (people: number[], done: () => void) => void
}) {
  const [ticked, setTicked] = useState<number[]>([])
  return (
    <Card>
      <section aria-label={title} className="flex flex-col gap-4">
        <Heading className="text-lg">
          {title} ({list.total})
        </Heading>
        <SearchField
          label="Name or email"
          value={search}
          onChange={(text) => {
            // Whoever is no longer in the list must not be added or removed along.
            setTicked([])
            onSearch(text)
          }}
          className="w-full"
        />
        {list.total === 0 ? (
          <p className="text-muted">{empty}</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {list.people.map(({ id, name, email }) => (
                <li key={id} className="py-2">
                  <Checkbox
                    label={name}
                    description={email}
                    value={ticked.includes(id)}
                    onChange={(on) => setTicked((now) => (on ? [...now, id] : now.filter((one) => one !== id)))}
                  />
                </li>
              ))}
            </ul>
            <Pagination page={at} perPage={list.perPage} total={list.total} name={page} />
            <div>
              <Button icon={icon} busy={busy} disabled={ticked.length === 0} onClick={() => onAct(ticked, () => setTicked([]))}>
                {act}
              </Button>
            </div>
          </>
        )}
      </section>
    </Card>
  )
}
