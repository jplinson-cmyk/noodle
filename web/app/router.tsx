import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { modules } from '../modules/index.ts'
import { lazily, type Route as Screen } from './module.ts'
import { NotFound, Problem } from './problem.tsx'
import { Bare, Everywhere, LoginFrame, Shell } from './shell.tsx'
import { useArrivalPage, useStart } from './start.ts'
import './unsaved.ts'

const kit: Screen[] = import.meta.env.DEV ? [{ path: '/dev/kit/*', page: () => import('../ui/dev-kit.tsx'), who: 'everyone' }] : []
/** Asked while the page is drawn, because the plugins come later than this file. */
const routes = () => [...modules.flatMap((module) => module.routes), ...kit]

const inFrame = (frame: Screen['frame'], who: 'open' | 'closed') => routes().filter((route) => (route.frame ?? 'page') === frame && (who === 'open') === (route.who === 'everyone'))

/** What stays open while something is left to do first: that page, and unless they still have to prove who they are, what belongs to their account. */
const openMeanwhile = (path: string, { next, mustProve }: { next: string | null; mustProve: boolean }) =>
  path === next || (!mustProve && (/^\/(account|email\/verify)\//.test(path) || (next === '/email/verify' && path === '/settings/profile')))

/** Sends somebody who is not logged in to the log in page, and back afterwards. Comfort only: every answer of the server asks for the right. */
function Gate({ who = 'person', children }: { who?: Screen['who']; children: ReactNode }) {
  const { person, site } = useStart()
  const { pathname, search } = useLocation()
  const arrival = useArrivalPage()
  // One page that says so, instead of an error at every part that asks the server for something.
  if (site.maintenance.on && !person?.isAdmin && who !== 'guest') return <Problem failure={{ status: 503, message: site.maintenance.message, fields: {} }} />
  if (who === 'everyone') return children
  if (who === 'guest') return person ? <Navigate to={arrival} replace /> : children
  if (!person) return <Navigate to={`/login?${new URLSearchParams({ next: pathname + search })}`} replace />
  if (person.next && !openMeanwhile(pathname, person)) return <Navigate to={person.next} replace />
  return children
}

const draw = (frame: Screen['frame']) =>
  [...inFrame(frame, 'closed'), ...inFrame(frame, 'open')].map(({ path, page, who }) => {
    const Page = lazily(page)
    return (
      <Route
        key={path}
        path={path}
        element={
          <Gate who={who}>
            <Page />
          </Gate>
        }
      />
    )
  })

export function Router() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Everywhere />}>
          <Route element={<LoginFrame />}>{draw('login')}</Route>
          <Route element={<Bare />}>{draw('bare')}</Route>
          <Route element={<Shell wide />}>{draw('wide')}</Route>
          <Route element={<Shell />}>
            {draw('page')}
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
