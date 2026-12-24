import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Avatar, Button, Pagination, SearchField, Table, useList } from '../../ui/index.ts'
import { act, ForumPage, useNumber } from './parts.tsx'

const explained: Record<string, string> = {
  forced: 'Everyone in the course is told about new posts here.',
  disabled: 'Nobody can subscribe to this forum.',
}

export default function Subscribers() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ search: '', page: 1 })
  const subscribers = useQuery(trpc.forums.subscribers.queryOptions({ activityId, ...list }, { placeholderData: keepPreviousData }))
  const choose = useMutation(trpc.forums.subscribePerson.mutationOptions(act()))
  return (
    <ForumPage query={subscribers} heading={() => 'Subscribers'} tabTitle={(forum) => `Subscribers of ${forum}`}>
      {({ mode, people, canChange, total, perPage }) => (
        <>
          <p className="mb-4 text-muted">{explained[mode] ?? 'These people are told about new posts here. People can also change it themselves.'}</p>
          <SearchField label="Search people" value={list.search} onChange={(search) => setList({ search })} className="mb-4 max-w-xs" />
          <Table
            label="Subscribers"
            head={
              <>
                <th scope="col">Name</th>
                <th scope="col">Subscribed</th>
              </>
            }
          >
            {people.map(({ id, name, picture, subscribed }) => (
              <tr key={id}>
                <th scope="row" className="text-start font-normal">
                  <span className="flex items-center gap-3">
                    <Avatar name={name} picture={picture} />
                    <span className="min-w-0 wrap-anywhere">{name}</span>
                  </span>
                </th>
                <td>
                  {canChange ? (
                    <Button
                      size="sm"
                      aria-pressed={subscribed}
                      aria-label={`Subscribe ${name}`}
                      busy={choose.isPending && choose.variables.userId === id}
                      onClick={() => choose.mutate({ activityId, userId: id, on: !subscribed })}
                    >
                      {subscribed ? 'Yes' : 'No'}
                    </Button>
                  ) : subscribed ? (
                    'Yes'
                  ) : (
                    'No'
                  )}
                </td>
              </tr>
            ))}
            {people.length === 0 && (
              <tr>
                <td colSpan={2}>Nobody found</td>
              </tr>
            )}
          </Table>
          <Pagination page={list.page} perPage={perPage} total={total} />
        </>
      )}
    </ForumPage>
  )
}
