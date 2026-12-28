import { keepPreviousData, skipToken, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Button, Heading, Load, Pagination, SearchField, Table, Time, toast, useList } from '../../ui/index.ts'
import { act } from '../people/parts.tsx'
import { BadgeForm } from './badge-form.tsx'
import { BadgeHeader, listOf } from './badge-parts.tsx'

export default function EditBadge() {
  const id = useNumber('badge')
  const navigate = useNavigate()
  const change = useMutation(
    trpc.reports.switchBadge.mutationOptions(
      act(({ on }: { on: boolean }) => (on ? 'People can now earn this badge.' : 'Nobody can earn this badge now. People who have it keep it.')),
    ),
  )
  const remove = useMutation(
    trpc.reports.deleteBadge.mutationOptions({
      ...told,
      onSuccess: () => {
        toast('Badge deleted.', 'success')
        navigate(listOf(query.data?.course ?? null), { replace: true })
      },
    }),
  )
  // While it is deleted nobody asks for it again: it would not be found.
  const stays = remove.isIdle || remove.isError
  const query = useQuery(trpc.reports.badge.queryOptions({ id }, { enabled: stays }))
  const course = query.data?.course ?? null
  return (
    <Load query={query} whole>
      {({ name, isActive, isHeld, isLocked, canGive, picture, choices, values }) => (
        <>
          <BadgeHeader
            course={course}
            title={name}
            actions={
              <>
                {isActive ? (
                  <Button busy={change.isPending} onClick={() => change.mutate({ id, on: false })}>
                    Disable access
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    busy={change.isPending}
                    confirm="People can earn this badge from now on, and the ways to earn it cannot be changed while it is available. Continue?"
                    onClick={() => change.mutate({ id, on: true })}
                  >
                    Enable access
                  </Button>
                )}
                {!isHeld && (
                  <Button busy={remove.isPending} confirm="Delete this badge? This cannot be undone." onClick={() => remove.mutate({ id })}>
                    Delete
                  </Button>
                )}
              </>
            }
          />
          <Alert tone={isActive ? 'success' : 'info'} className="mb-4">
            {isActive ? 'People can earn this badge.' : 'Nobody can earn this badge now. Choose "Enable access" when it is ready.'}
          </Alert>
          <BadgeForm key={id} id={id} course={course} values={values} choices={choices} picture={picture} locked={isLocked} />
          {stays && <Recipients id={id} canGive={canGive} person={course ? 'student' : 'person'} />}
        </>
      )}
    </Load>
  )
}

function Recipients({ id, canGive, person }: { id: number; canGive: boolean; person: string }) {
  const [{ page }] = useList({ page: 1 })
  const query = useQuery(trpc.reports.recipients.queryOptions({ id, page }, { placeholderData: keepPreviousData }))
  const takeBack = useMutation(trpc.reports.takeBackBadge.mutationOptions(act('Badge taken back.')))
  return (
    <Load query={query}>
      {({ total, perPage, people }) => (
        <section aria-label="Recipients" className="mt-10">
          <Heading className="mb-4">Recipients ({total})</Heading>
          {canGive && <Give id={id} label={`Give this badge to a ${person}`} />}
          {total === 0 ? (
            <p className="text-muted">Nobody has this badge yet.</p>
          ) : (
            <Table
              label="Recipients"
              head={
                <>
                  <th scope="col">Name</th>
                  <th scope="col">Date</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {people.map((one) => (
                <tr key={one.id}>
                  <th scope="row" className="wrap-anywhere">
                    {one.name}
                  </th>
                  <td>
                    <Time value={one.at} />
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" to={`/badges/${one.hash}`}>
                        View badge<span className="sr-only">: {one.name}</span>
                      </Button>
                      {one.canTakeBack && (
                        <Button
                          size="sm"
                          busy={takeBack.isPending && takeBack.variables.awardId === one.id}
                          confirm="Take this badge back?"
                          onClick={() => takeBack.mutate({ id, awardId: one.id })}
                        >
                          Take back<span className="sr-only">: {one.name}</span>
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination page={page} perPage={perPage} total={total} />
        </section>
      )}
    </Load>
  )
}

function Give({ id, label }: { id: number; label: string }) {
  const [text, setText] = useState('')
  const search = text.trim()
  const found = useQuery(trpc.reports.candidates.queryOptions(search.length >= 2 ? { id, search } : skipToken, { placeholderData: keepPreviousData }))
  const give = useMutation(trpc.reports.giveBadge.mutationOptions(act('Badge given.')))
  return (
    <div className="mb-6 max-w-xl">
      <p aria-hidden="true" className="mb-1.5 font-medium">
        {label}
      </p>
      <SearchField label={label} placeholder="Type at least two letters of a name" className="w-full" value={text} onChange={setText} />
      {search.length >= 2 && found.data && (
        <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-surface" aria-live="polite">
          {found.data.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">{person.name}</span>
              <Button size="sm" busy={give.isPending && give.variables.userId === person.id} onClick={() => give.mutate({ id, userId: person.id })}>
                Give badge<span className="sr-only">: {person.name}</span>
              </Button>
            </li>
          ))}
          {found.data.length === 0 && <li className="px-3 py-2 text-muted">Nobody without this badge has this name.</li>}
        </ul>
      )}
    </div>
  )
}
