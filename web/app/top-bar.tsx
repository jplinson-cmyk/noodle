import { type ComponentProps, Suspense, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { modules } from '../modules/index.ts'
import { Avatar } from '../ui/bits.tsx'
import { cx } from '../ui/cx.ts'
import { Icon, type IconName } from '../ui/icon.tsx'
import { RadioGroup } from '../ui/inputs.tsx'
import { Menu, MenuChoice, MenuItem, MenuSeparator } from '../ui/menu.tsx'
import { Modal } from '../ui/modal.tsx'
import { currentTab, type Tab, Tabs } from '../ui/tabs.tsx'
import { useCourse } from './course.tsx'
import { setEditMode, useEditMode } from './edit-mode.ts'
import { useCurrentFrame } from './frame.tsx'
import { Logo } from './logo.tsx'
import { lazily, placed } from './module.ts'
import { logOut, useCurrentPerson, useSite, useStart } from './start.ts'
import { type Appearance, setAppearance, useAppearance } from './theme.ts'

const bell = placed(modules, 'bell')
const Bell = bell && lazily(bell)
const messages = placed(modules, 'messages')
const Messages = messages && lazily(messages)
const role = placed(modules, 'courseRole')
const CourseRole = role && lazily(role)

/** The main links. Every page of a course belongs to My courses. */
function useLinks(): Tab[] {
  const { menu, myCourses } = useSite()
  const person = useCurrentPerson()
  const { pathname } = useLocation()
  const links: Tab[] = [{ label: 'Home', url: '/', current: pathname === '/' }]
  if (person) {
    links.push({ label: 'Dashboard', url: '/dashboard' })
    if (myCourses) links.push({ label: 'My courses', url: '/my/courses', also: ['/courses', '/activities'] })
    if (person.managesSite) links.push({ label: 'Site administration', url: '/admin' })
  }
  return [...links, ...menu.map((link) => ({ label: link.label, url: link.url, newTab: link.new_tab }))]
}

/** Every page's bar: links left, tools right. */
export function TopBar() {
  const { colourModes } = useSite()
  const person = useCurrentPerson()
  const { courseId, canEdit } = useCurrentFrame()
  const course = useCourse(courseId).data
  const mayEdit = canEdit ?? course?.canEdit
  const links = useLinks()
  // Somebody who still has to show who they are sees nothing of the account yet.
  const ready = person && !person.mustProve

  return (
    <header className="topbar">
      <SiteMenu links={links} />
      <Logo compact className="md:me-2" />
      <div className="min-w-0 flex-1 max-md:hidden">
        <Tabs items={links} label="Site" max={10} bare />
      </div>
      <div className="flex-1 md:hidden" />
      {person && <CourseSearch />}
      {colourModes && <ColourMenu />}
      {ready && (
        <Suspense>
          {Bell && <Bell />}
          {Messages && <Messages />}
        </Suspense>
      )}
      {person && mayEdit && <EditSwitch />}
      {person ? (
        <PersonMenu />
      ) : (
        <a href="/login" className="shrink-0 rounded-sm px-2 text-accent-content hover:underline">
          Log in
        </a>
      )}
    </header>
  )
}

/** The main links on a phone. */
function SiteMenu({ links }: { links: Tab[] }) {
  const { colourModes } = useSite()
  const appearance = useAppearance()
  const { pathname } = useLocation()
  const current = currentTab(links, pathname)
  const [open, setOpen] = useState(false)
  // Another page closes it
  useEffect(() => setOpen(false), [pathname])
  return (
    <Modal
      title="Menu"
      side="start"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button type="button" className="topbar-icon -ms-2 md:hidden" aria-label="Open menu">
          <Icon name="bars-3" />
        </button>
      }
    >
      <nav aria-label="Site" className="flex flex-col p-2">
        {links.map((link) => (
          <SiteLink key={link.url + link.label} link={link} current={link === current} onClick={() => setOpen(false)} />
        ))}
      </nav>
      {colourModes && (
        <div className="border-t border-line p-4">
          <RadioGroup label="Light or dark" value={appearance} onChange={setAppearance} options={{ light: 'Light', dark: 'Dark', system: 'Same as device' }} />
        </div>
      )}
    </Modal>
  )
}

function SiteLink({ link, current, onClick }: { link: Tab; current: boolean; onClick: () => void }) {
  const navigate = useNavigate()
  const inside = link.url.startsWith('/') && !link.newTab
  return (
    <a
      href={link.url}
      className="pill h-12"
      aria-current={current ? 'page' : undefined}
      {...(link.newTab ? { target: '_blank', rel: 'noopener' } : {})}
      onClick={(event) => {
        onClick()
        if (!inside || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        navigate(link.url)
      }}
    >
      {link.label}
    </a>
  )
}

/** On a phone the icon opens the same field across the whole bar. */
function CourseSearch() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    setTimeout(() => opener.current?.focus())
  }
  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])
  return (
    <>
      <search
        className={cx(
          'flex shrink-0 items-center gap-1 max-md:absolute max-md:inset-0 max-md:z-10 max-md:bg-surface max-md:px-3 md:w-40 lg:w-44 xl:w-60',
          !open && 'max-md:hidden',
        )}
      >
        <form
          className="relative min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault()
            const text = field.current?.value.trim() ?? ''
            setOpen(false)
            navigate(text ? `/courses?${new URLSearchParams({ search: text })}` : '/courses')
          }}
        >
          <Icon name="magnifying-glass" size={20} className="pointer-events-none absolute start-2.5 top-2.5 text-muted" />
          <input
            ref={field}
            type="search"
            maxLength={100}
            placeholder="Search"
            aria-label="Search courses"
            onKeyDown={(event) => event.key === 'Escape' && open && close()}
            className="control h-10 ps-10 pe-2"
          />
        </form>
        <button type="button" onClick={close} className="topbar-icon md:hidden" aria-label="Close search">
          <Icon name="x-mark" />
        </button>
      </search>
      <button ref={opener} type="button" onClick={() => setOpen(true)} className="topbar-icon md:hidden" aria-label="Search courses">
        <Icon name="magnifying-glass" />
      </button>
    </>
  )
}

function ColourMenu() {
  const appearance = useAppearance()
  return (
    <Menu
      trigger={
        <button type="button" className="topbar-icon max-md:hidden" aria-label="Light or dark">
          <Icon name="sun" className="dark:hidden" />
          <Icon name="moon" className="hidden dark:block" />
        </button>
      }
    >
      <MenuChoice value={appearance} onChange={(next) => setAppearance(next as Appearance)} options={{ light: 'Light', dark: 'Dark', system: 'System' }} />
    </Menu>
  )
}

function EditSwitch() {
  const editing = useEditMode()
  return (
    <button type="button" role="switch" aria-checked={editing} onClick={() => setEditMode(!editing)} className="group flex h-10 shrink-0 items-center gap-2 rounded-sm px-1">
      <span className="max-lg:sr-only">Edit mode</span>
      <span className="flex h-4 w-8 items-center rounded-full bg-muted p-0.5 group-aria-checked:justify-end group-aria-checked:bg-accent dark:bg-line dark:ring-1 dark:ring-line-strong">
        <span className="size-3 rounded-full bg-white" />
      </span>
    </button>
  )
}

function PersonMenu() {
  const { personMenu } = useStart()
  const person = useCurrentPerson()
  const { courseId } = useCurrentFrame()
  if (!person) return null
  const groups = [personMenu.filter((item) => item.order < 100), personMenu.filter((item) => item.order >= 100)]
  return (
    <Menu
      className="min-w-56"
      trigger={
        <button type="button" className="flex h-10 shrink-0 items-center gap-2 rounded-sm px-1 hover:bg-sunk-strong" aria-label={`User menu for ${person.name}`}>
          <Avatar name={person.name} picture={person.picture} />
          <span className="max-w-28 truncate max-lg:hidden" aria-hidden="true">
            {person.name.split(' ')[0]}
          </span>
          <Icon name="chevron-down" size={16} className="max-md:hidden" />
        </button>
      }
    >
      {groups.map(
        (group, i) =>
          (group.length > 0 || i === 1) && (
            <div key={i === 0 ? 'own' : 'settings'}>
              {group.map((item) => (
                <MenuItem key={item.url} to={item.url}>
                  {item.label}
                </MenuItem>
              ))}
              {i === 1 && courseId && CourseRole && (
                <Suspense>
                  <CourseRole courseId={courseId} />
                </Suspense>
              )}
              <MenuSeparator />
            </div>
          ),
      )}
      <MenuItem onSelect={logOut}>Log out</MenuItem>
    </Menu>
  )
}

/** For the bell and the messages: an icon with the number of unread things. The rest goes to the button, so it can be the trigger of a <Popup>. */
export function TopBarButton({ icon, label, unread = 0, ...rest }: { icon: IconName; label: string; unread?: number } & ComponentProps<'button'>) {
  return (
    <button type="button" className="topbar-icon" aria-label={label} {...rest}>
      <Icon name={icon} />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute end-0 top-0 min-w-4.5 rounded-full bg-yolk px-1 text-center text-[0.6875rem] leading-4.5 font-semibold text-yolk-ink tabular-nums"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  )
}
