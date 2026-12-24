import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigationType } from 'react-router'
import { modules } from '../modules/index.ts'
import { Alert, Time } from '../ui/bits.tsx'
import { ConfirmDialog } from '../ui/confirm.tsx'
import { cx } from '../ui/cx.ts'
import { Loading } from '../ui/load.tsx'
import { Toaster } from '../ui/toast.tsx'
import { useCourse } from './course.tsx'
import { Crash } from './crash.tsx'
import { Drawer } from './drawer.tsx'
import { FrameProvider, FrameRoot, useColumn, useCurrentFrame } from './frame.tsx'
import { Logo, Noodle } from './logo.tsx'
import { lazily, placed } from './module.ts'
import { PageHelp } from './page-help.tsx'
import { useCurrentPerson, useSite } from './start.ts'
import { TopBar } from './top-bar.tsx'

/** Around every page, whatever its frame: toasts, questions, and where one is after a change of page. */
export function Everywhere() {
  useArrival()
  return (
    <FrameProvider>
      <Outlet />
      <Toaster />
      <ConfirmDialog />
    </FrameProvider>
  )
}

/** After a change of page the focus and the window start at the top, as if the page had been loaded. */
function useArrival() {
  const { pathname } = useLocation()
  const way = useNavigationType()
  const [first] = useState(pathname)
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    if (!moved && pathname === first) return
    setMoved(true)
    // Not after Back: the browser looks for the old place itself.
    if (way !== 'POP' && !location.hash) scrollTo(0, 0)
    // A page that still loads takes the focus from <main> to its title when it is there: see PageHeader.
    const main = document.getElementById('main')
    ;(main?.querySelector('h1') ?? main)?.focus({ preventScroll: true })
  }, [pathname, way, first, moved])
}

const index = placed(modules, 'courseIndex')
const CourseIndex = index && lazily(index)
const notice = placed(modules, 'courseNotice')
const CourseNotice = notice && lazily(notice)

/** The page: top bar, a centred column (or the whole width), and a drawer on either side. */
export function Shell({ wide }: { wide?: boolean }) {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [main, setMain] = useState<HTMLElement | null>(null)
  const { courseId, activityId } = useCurrentFrame()
  const course = useCourse(courseId).data
  const person = useCurrentPerson()
  const { pathname } = useLocation()
  useColumn(main)

  return (
    <>
      <a href="#main" className="sr-only z-50 rounded-sm bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">
        Skip to content
      </a>
      <TopBar />
      <div ref={setRoot} className={cx('frame', wide && 'frame-full')}>
        {courseId && person && CourseIndex && (
          <Drawer
            side="start"
            label="course index"
            open
            header={
              <Link to={`/courses/${courseId}`} className="line-clamp-2 font-bold text-accent-content hover:underline">
                {course?.title}
              </Link>
            }
          >
            <Suspense fallback={<Loading />}>
              <CourseIndex courseId={courseId} activityId={activityId} />
            </Suspense>
          </Drawer>
        )}
        <main ref={setMain} id="main" tabIndex={-1} className="outline-none">
          <SiteNotice />
          {courseId && person && CourseNotice && (
            <Suspense>
              <CourseNotice courseId={courseId} />
            </Suspense>
          )}
          <FrameRoot element={root}>
            {/* A page that breaks leaves the bar standing, and the next page starts anew. */}
            <Crash key={pathname}>
              <Suspense fallback={<Loading />}>
                <Outlet />
              </Suspense>
            </Crash>
          </FrameRoot>
        </main>
        <PageHelp />
      </div>
    </>
  )
}

/** Maintenance that is planned or going on. */
function SiteNotice() {
  const { maintenance } = useSite()
  const person = useCurrentPerson()
  if (maintenance.at)
    return (
      <Alert tone="warning" className="mb-4">
        Maintenance is planned for <Time value={maintenance.at} />. Save your work before then.
      </Alert>
    )
  if (maintenance.on && person?.isAdmin)
    return (
      <Alert tone="warning" className="mb-4">
        Maintenance mode is on. Only administrators can use the site.
      </Alert>
    )
  return null
}

/** Few sites have such a text, so what turns it into HTML is not part of the first download. */
const Markdown = lazy(async () => ({ default: (await import('../ui/markdown.tsx')).Markdown }))

/** Logging in and the pages around it: the site on the left, one form on the right. A phone shows the form only. */
export function LoginFrame() {
  const { name, logo, loginBackground, welcome, summary } = useSite()
  const { pathname } = useLocation()
  const text = welcome ?? summary
  return (
    // A theme can leave out the left side, but not one that an administrator filled.
    <div className={cx('grid min-h-svh lg:grid-cols-2', !loginBackground && !welcome && 'auth-grid')}>
      <div
        className="auth-side relative flex flex-col items-center justify-center gap-6 overflow-hidden bg-accent-active bg-cover bg-center p-12 text-center text-white max-lg:hidden"
        style={loginBackground ? { backgroundImage: `linear-gradient(rgb(0 0 0 / .6), rgb(0 0 0 / .6)), url(${JSON.stringify(loginBackground)})` } : undefined}
      >
        {!loginBackground && (logo ? <img src={logo} alt="" className="max-h-24 max-w-60 object-contain" /> : <Noodle className="size-24" />)}
        <p className="max-w-md text-[2rem]/[2.375rem] font-bold wrap-anywhere">Welcome to {name}</p>
        {text ? (
          <Suspense>
            <Markdown text={text} className="max-w-md text-lg [&_a]:text-white!" />
          </Suspense>
        ) : (
          <p className="max-w-md text-lg">Your courses, work and marks in one place.</p>
        )}
      </div>
      <main id="main" tabIndex={-1} className="flex flex-col items-center justify-center bg-surface px-4 py-10 outline-none">
        <div className="w-full max-w-[400px]">
          <Logo className="mb-8 w-fit" />
          <Crash key={pathname}>
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </Crash>
          <PageHelp />
        </div>
      </main>
    </div>
  )
}

/** Nothing around the page, for printing. */
export const Bare = () => {
  const { pathname } = useLocation()
  return (
    <Crash key={pathname}>
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </Crash>
  )
}
