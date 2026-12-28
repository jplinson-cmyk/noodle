import { useMutation, useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, cx, Load, TextLink } from '../../ui/index.ts'
import { NoticeText, useOpenNotice } from './notice.tsx'
import { Ago } from './parts.tsx'

const Line = ({ children }: { children: string }) => <p className="px-4 py-8 text-center text-muted">{children}</p>

/** What hangs on the bell: the newest notices and the way to all of them. */
export default function Latest({ unread, close }: { unread: boolean; close: () => void }) {
  const readAll = useMutation(trpc.messages.notices.readAll.mutationOptions(told))
  const open = useOpenNotice()
  return (
    <>
      <div className="flex items-center gap-1 border-b border-line px-3 py-2">
        <h2 className="flex-1 font-bold">Notifications</h2>
        {unread && <Button size="sm" variant="ghost" icon="check" onClick={() => readAll.mutate()} aria-label="Mark all as read" title="Mark all as read" />}
        <Button
          size="sm"
          variant="ghost"
          icon="cog-6-tooth"
          to="/preferences/notifications"
          onClick={close}
          aria-label="Notification preferences"
          title="Notification preferences"
        />
      </div>
      <div className="max-h-[min(28rem,60dvh)] overflow-y-auto">
        <Load query={useQuery(trpc.messages.notices.latest.queryOptions())} loading={<Line>Loading</Line>} empty={<Line>You have no notifications</Line>}>
          {(notices) => (
            <ul className="divide-y divide-line">
              {notices.map((notice) => (
                <li key={notice.id}>
                  <button
                    type="button"
                    onClick={() => {
                      open(notice.id)
                      close()
                    }}
                    className={cx('flex w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-start -outline-offset-2 hover:bg-sunk-strong', !notice.read && 'bg-accent-soft')}
                  >
                    <NoticeText
                      notice={notice}
                      body={notice.body && notice.body.length > 100 ? `${notice.body.slice(0, 100)}...` : notice.body}
                      when={<Ago value={notice.created_at} />}
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </div>
      <TextLink to="/notifications" onClick={close} className="block rounded-b-lg border-t border-line px-3 py-2.5 text-center -outline-offset-2">
        See all
      </TextLink>
    </>
  )
}
