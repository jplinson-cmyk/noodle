import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { fromServer } from '../../shared/from-server.ts'
import { confirm } from '../ui/confirm.tsx'

/** What holds Back at the moment. */
let hold: ((event: PopStateEvent) => void) | null = null
// The window calls its listeners in the order they were added, and the router must not hear of a Back that is undone. So router.tsx loads this file.
addEventListener('popstate', (event) => hold?.(event))

/** Asks before somebody leaves the page with changes that are not saved: by a link, with Back or by closing it. One for each page. navigate() does not ask. */
export function useUnsaved(dirty: boolean): void {
  const navigate = useNavigate()
  const { key } = useLocation()
  // key: another place in the history has another number.
  useEffect(() => {
    if (!dirty) return
    const ask = () => confirm('Leave this page without saving what you changed?', 'Leave')
    const close = (event: BeforeUnloadEvent) => event.preventDefault()
    const link = async (event: MouseEvent) => {
      const to = (event.target as Element).closest('a')
      const stays = !to || to.target === '_blank' || to.origin !== location.origin || to.pathname === location.pathname || fromServer.test(to.pathname)
      if (stays || event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      if (await ask()) navigate(to.pathname + to.search + to.hash)
    }
    // This router cannot hold Back, and the one that can makes the first download 21 kB larger. So Back is undone.
    const here = location.pathname
    const place = Number(history.state?.idx)
    const back = async (event: PopStateEvent) => {
      if (location.pathname === here) return
      event.stopImmediatePropagation()
      const steps = Number(event.state?.idx) - place || -1
      history.go(-steps)
      if (!(await ask())) return
      hold = null
      history.go(steps)
    }
    addEventListener('beforeunload', close)
    hold = back
    // On its way down, before the link itself hears of it.
    addEventListener('click', link, true)
    return () => {
      removeEventListener('beforeunload', close)
      hold = null
      removeEventListener('click', link, true)
    }
  }, [dirty, key, navigate])
}
