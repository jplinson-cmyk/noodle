import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, cx, EmptyState, Load, PageHeader, Pagination, Select, Time, useList } from '../../ui/index.ts'
import { NoticeText, titleOf, useOpenNotice } from './notice.tsx'

export default function NotificationCentre() {
  const [{ filter, page }, setList] = useList({ filter: 'all', page: 1 })
  const unreadOnly = filter === 'unread'
  const list = useQuery(trpc.messages.notices.list.queryOptions({ unreadOnly, page: Math.max(1, page) }, { placeholderData: keepPreviousData }))
  const open = useOpenNotice()
  const read = useMutation(trpc.messages.notices.read.mutationOptions(told))
  const readAll = useMutation(trpc.messages.notices.readAll.mutationOptions(told))
  const remove = useMutation(trpc.messages.notices.remove.mutationOptions(told))
  return (
    <>
      <PageHeader
        title="Notifications"
        actions={
          <>
            {list.data?.hasUnread && (
              <Button icon="check" onClick={() => readAll.mutate()}>
                Mark all as read
              </Button>
            )}
            <Button icon="cog-6-tooth" to="/preferences/notifications" aria-label="Notification preferences" title="Notification preferences" />
          </>
        }
      />
      <Select
        label="Show"
        hideLabel
        size="sm"
        className="mb-4 w-40"
        options={{ all: 'All', unread: 'Unread' }}
        value={unreadOnly ? 'unread' : 'all'}
        onChange={(filter: string) => setList({ filter })}
      />
      <Load query={list}>
        {({ rows, total }) =>
          total === 0 ? (
            <EmptyState icon="bell" title={unreadOnly ? 'Nothing unread' : 'No notifications yet'}>
              You will hear about marks, announcements and deadlines here.
            </EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface empty:hidden">
                {rows.map((notice) => (
                  <li key={notice.id} className={cx('flex items-start gap-1 pe-2', !notice.read && 'bg-accent-soft')}>
                    <button
                      type="button"
                      onClick={() => open(notice.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-4 px-4 py-3 text-start -outline-offset-2 hover:bg-sunk-strong"
                    >
                      <NoticeText notice={notice} body={notice.body} when={<Time value={notice.created_at} />} />
                    </button>
                    {!notice.read && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="check"
                        className="mt-2"
                        onClick={() => read.mutate({ id: notice.id })}
                        aria-label={`Mark as read: ${titleOf(notice)}`}
                        title="Mark as read"
                      />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="x-mark"
                      className="mt-2"
                      onClick={() => remove.mutate({ id: notice.id })}
                      aria-label={`Remove: ${titleOf(notice)}`}
                      title="Remove"
                    />
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <Pagination page={page} perPage={20} total={total} />
              </div>
            </>
          )
        }
      </Load>
    </>
  )
}
