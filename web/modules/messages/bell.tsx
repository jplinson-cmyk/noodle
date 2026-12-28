import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { trpc } from '../../app/api.ts'
import { usePerson } from '../../app/start.ts'
import { TopBarButton } from '../../app/top-bar.tsx'
import { Popup } from '../../ui/index.ts'

/** Nothing of it is loaded before somebody opens it. */
const Latest = lazy(() => import('./latest.tsx'))

/** The bell in the top bar and the short list it opens. */
export default function Bell() {
  const { next } = usePerson()
  const { data: unread = 0 } = useQuery(trpc.messages.notices.unread.queryOptions(undefined, { enabled: !next, refetchInterval: 60_000 }))
  // Something is left to do before the site is open.
  if (next) return null
  return (
    <Popup label="Notifications" trigger={<TopBarButton icon="bell" label={unread ? `Notifications, ${unread} unread` : 'Notifications'} unread={unread} />}>
      {(close) => (
        <Suspense fallback={<p className="px-4 py-8 text-center text-muted">Loading</p>}>
          <Latest unread={unread > 0} close={close} />
        </Suspense>
      )}
    </Popup>
  )
}
