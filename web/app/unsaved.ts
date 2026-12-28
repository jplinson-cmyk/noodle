import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { fromServer } from '../../shared/from-server.ts'
import { confirm } from '../ui/confirm.tsx'

/** Asks before somebody leaves the page with changes that are not saved: by a link, with Back or by closing it. navigate() does not ask. */
export function useUnsaved(dirty: boolean): void {
  const navigate = useNavigate()
  const { key } = useLocation()
  // biome-ignore lint/correctness/useExhaustiveDependencies: another place in the history has another number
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
    // This router cannot hold Back, and the one that can makes the first download 21 kB larger. So Back is undone before the router hears of it.
    const here = location.pathname
    const place = Number(history.state?.idx)
    const back = async (event: PopStateEvent) => {
      if (location.pathname === here) return
      event.stopImmediatePropagation()
      const steps = Number(event.state?.idx) - place || -1
      history.go(-steps)
      if (!(await ask())) return
      removeEventListener('popstate', back, true)
      history.go(steps)
    }
    addEventListener('beforeunload', close)
    addEventListener('popstate', back, true)
    // On its way down, before the link itself hears of it.
    addEventListener('click', link, true)
    return () => {
      removeEventListener('beforeunload', close)
      removeEventListener('popstate', back, true)
      removeEventListener('click', link, true)
    }
  }, [dirty, key, navigate])
}
