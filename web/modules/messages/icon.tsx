import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { trpc } from '../../app/api.ts'
import { usePerson } from '../../app/start.ts'
import { TopBarButton } from '../../app/top-bar.tsx'
import { Icon, Loading } from '../../ui/index.ts'

/** Nothing of it is loaded before somebody opens it. */
const Drawer = lazy(() => import('./drawer.tsx'))

/** Pages that take the whole width have a bar of their own, so what is open is kept outside of it. */
let kept: { open: boolean; conversationId: number | null } = { open: false, conversationId: null }

/** The speech bubble in the top bar, its number, and the drawer it opens. */
export default function MessagesIcon() {
  const { next } = usePerson()
  const { data: unread } = useQuery(trpc.messages.unread.queryOptions(undefined, { enabled: !next, refetchInterval: 60_000 }))
  const { pathname } = useLocation()
  const [{ open, conversationId }, setState] = useState(kept)
  const change = (now: Partial<typeof kept>) => {
    kept = { ...kept, ...now }
    setState(kept)
  }
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)

  // On a phone the drawer covers the page that was asked for, and the page with the messages shows the same list itself.
  useLayoutEffect(() => {
    kept = { ...kept, open: kept.open && innerWidth >= 640 && !pathname.startsWith('/messages') }
    setState(kept)
  }, [pathname])
  // What had the focus is gone once another conversation opens.
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open, conversationId])

  // Something is left to do before the site is open, or messages are turned off.
  if (next || unread === null) return null
  const hide = () => {
    change({ open: false })
    button.current?.focus()
  }
  return (
    <>
      <TopBarButton
        ref={button}
        icon="chat-bubble-oval-left"
        label={unread ? `Messages, ${unread} unread ${unread === 1 ? 'conversation' : 'conversations'}` : 'Messages'}
        unread={unread}
        aria-expanded={open}
        aria-controls="messages-drawer"
        onClick={() => (open ? hide() : change({ open: true }))}
      />
      {open && (
        // Not a dialog: the page beside it stays usable.
        <section
          ref={panel}
          id="messages-drawer"
          tabIndex={-1}
          aria-label="Messages"
          // Escape closes a menu first.
          onKeyDown={(event) => event.key === 'Escape' && !event.defaultPrevented && hide()}
          className="fixed end-0 top-(--topbar) bottom-0 z-50 w-full border-s border-line bg-surface shadow-lg outline-none sm:w-96"
        >
          <button type="button" className="topbar-icon absolute! end-2 top-2" onClick={hide} aria-label="Close messages">
            <Icon name="x-mark" />
          </button>
          <Suspense fallback={<Loading />}>
            <Drawer conversationId={conversationId} onOpen={(id) => change({ conversationId: id })} />
          </Suspense>
        </section>
      )}
    </>
  )
}
