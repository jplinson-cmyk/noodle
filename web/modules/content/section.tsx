import { createContext, type ReactNode, Suspense, use } from 'react'
import { Link, useLocation } from 'react-router'
import { api } from '../../app/api.ts'
import { lazily } from '../../app/module.ts'
import { ActivityIcon, Badge, Button, Checkbox, cx, Icon, LinkButton, SortableGroup, SortableItem, TextLink } from '../../ui/index.ts'
import { ActivityMenu, Chevron, Handle, InlineName, SectionMenu } from './controls.tsx'
import { type CourseContents, type Row, type Section, share, type useAct, type useCollapse } from './outline.ts'
import { ActivityDates, Completion, Prose, Restricted, screensOf } from './parts.tsx'

/** What was ticked under "Bulk actions": sections or activities, never both. */
export type Picked = { kind: 'section' | 'activity'; ids: number[] }

type PageState = {
  courseId: number
  contents: CourseContents
  editing: boolean
  /** Null while bulk actions are off. */
  picked: Picked | null
  pick: (picked: Picked) => void
  collapse: ReturnType<typeof useCollapse>
  act: ReturnType<typeof useAct>
}
export const PageContext = createContext<PageState | null>(null)
function usePage(): PageState {
  const page = use(PageContext)
  if (!page) throw new Error('This belongs on the course page.')
  return page
}

/** The address leads to this row. The browser marks a row itself only when the whole page is loaded, not after a link inside the program. */
const useIsTarget = (id: string) => useLocation().hash === `#${id}`

const sectionUrl = (courseId: number, sectionId: number) => `/courses/${courseId}?section=${sectionId}`
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? '' : 's'}`

/** One thing under "Bulk actions". Sections and activities cannot be ticked together. */
function Pick({ kind, id, label, className }: { kind: Picked['kind']; id: number; label: string; className: string }) {
  const { picked, pick } = usePage()
  if (!picked) return null
  const ids = picked.kind === kind ? picked.ids : []
  return (
    <Checkbox
      label={label}
      hideLabel
      className={className}
      disabled={picked.kind !== kind && picked.ids.length > 0}
      value={ids.includes(id)}
      onChange={(on: boolean) => pick({ kind, ids: on ? [...ids, id] : ids.filter((other) => other !== id) })}
    />
  )
}

const HiddenBadge = () => <Badge icon="eye-slash">Hidden from students</Badge>

// ---- Sections

/** index: its place in the list without General. alone: opened by its own address. summary: the page only says how much is in it. */
export function SectionCard({ section, index, alone, summary }: { section: Section; index: number; alone: boolean; summary: boolean }) {
  const { courseId, contents, editing, collapse, act } = usePage()
  const inList = editing && !alone
  const { id, title, isGeneral, isLocked, isVisible, reasons } = section
  // General has no title bar unless it was given a name or is being edited.
  const isBare = isGeneral && !editing && !section.hasOwnTitle
  const closes = !isGeneral && !summary && !alone
  const isClosed = closes && collapse.isClosed(id)
  const url = isGeneral || alone ? undefined : sectionUrl(courseId, id)
  const hasText = reasons.length > 0 || section.summary
  const isTarget = useIsTarget(`section-${id}`)

  const card = (handle: ReactNode) => (
    <section
      id={`section-${id}`}
      data-outline
      aria-label={title}
      className={cx(
        'card group/section relative mb-4 scroll-mt-20 rounded-2xl border',
        isTarget ? 'border-accent' : 'border-line',
        section.isCurrent && 'border-s-4 border-s-accent',
        isVisible ? 'bg-surface' : 'bg-sunk',
      )}
    >
      {!isBare && (
        <div className="flex items-start gap-2 p-4">
          {!isGeneral && <Pick kind="section" id={id} label={`Select section ${title}`} className="mt-1.5" />}
          <Handle of={{ kind: 'section', id, title }} className="mt-0.5 max-sm:hidden">
            {handle}
          </Handle>
          {closes && (
            <Chevron
              isClosed={isClosed}
              onFlip={() => collapse.flip(id)}
              controls={`section-${id}-content`}
              name={title}
              size={20}
              className="size-9 rounded-full bg-accent-soft text-accent-content"
            />
          )}
          <div className="min-w-0 flex-1 pt-1">
            <h2 className="text-2xl/[1.8125rem] font-bold wrap-anywhere">
              {editing ? (
                <InlineName key={title} name={title} to={url} onSave={(name) => act(() => api.content.changeSection.mutate({ sectionId: id, title: name }))} />
              ) : url && !isLocked ? (
                <Link to={url} className="rounded-sm hover:underline">
                  {title}
                </Link>
              ) : (
                title
              )}
            </h2>
            <div className="mt-1 flex flex-wrap gap-2 empty:hidden">
              {section.isCurrent && <Badge tone="info">{contents.isWeekly ? 'This week' : 'Highlighted'}</Badge>}
              {!isVisible && <HiddenBadge />}
            </div>
          </div>
          {editing && <SectionMenu section={section} isWeekly={contents.isWeekly} courseId={courseId} onPage />}
        </div>
      )}

      <div id={`section-${id}-content`} hidden={isClosed}>
        {hasText && (
          <div className={cx("px-4 pb-4 space-y-2", isBare && "pt-4")}>
            <Restricted reasons={reasons} locked={isLocked} />
            {section.summary && <Prose courseId={courseId} text={section.summary} />}
          </div>
        )}
        {!isLocked &&
          (summary && !isGeneral ? (
            <Summary section={section} />
          ) : (
            (section.activities.length > 0 || editing) && (
              <div className={cx('rounded-b-2xl bg-sunk px-3 pt-1 pb-4 sm:px-4', isBare && !hasText ? 'rounded-t-2xl' : 'border-t border-line')}>
                <Rows sectionId={id} name={title} rows={section.activities} />
              </div>
            )
          ))}
      </div>

      {inList && (
        <button
          type="button"
          onClick={() => addSection(act, courseId, section.position + 1)}
          className="absolute start-1/2 top-full z-10 -mt-1 flex size-6 -translate-x-1/2 items-center justify-center rounded-full bg-accent text-accent-foreground opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100 rtl:translate-x-1/2"
          aria-label={`Add a section after ${title}`}
        >
          <Icon name="plus" size={16} />
        </button>
      )}
    </section>
  )
  return inList && !isGeneral ? (
    <SortableItem as="div" id={`section-${id}`} index={index} group="sections" type="section" label={handleLabel(`section ${title}`)}>
      {card}
    </SortableItem>
  ) : (
    card(null)
  )
}

const handleLabel = (name: string) => `${name}. Drag it, or press the up and down arrow keys.`

/** position: its number. Without one it comes at the end. */
export const addSection = (act: ReturnType<typeof useAct>, courseId: number, position: number | null = null) =>
  act(async () => {
    const { title } = await api.content.addSection.mutate({ courseId, position })
    share({ said: `${title} added.` })
  })

/** In place of the activities, where the page only lists the sections. */
function Summary({ section }: { section: Section }) {
  const inside = section.activities.flatMap((activity) => [activity, ...(activity.inside?.activities ?? [])])
  const tracked = inside.flatMap(({ completion }) => (completion?.learner ? [completion] : []))
  return (
    <p className="px-4 pb-4 text-sm text-muted">
      {inside.length === 1 ? '1 activity' : `${inside.length} activities`}
      {tracked.length > 0 && ` · ${tracked.filter(({ done }) => done).length} of ${tracked.length} done`}
    </p>
  )
}

// ---- Activities

/** The activities of a section, or of the inside of a subsection (nested). */
function Rows({ sectionId, name, rows, nested = false }: { sectionId: number; name: string; rows: Row[]; nested?: boolean }) {
  const { editing, picked, pick } = usePage()
  const all = rows.map((row) => row.id)
  const pickAll = () => {
    const others = picked?.ids.filter((id) => !all.includes(id)) ?? []
    pick({ kind: 'activity', ids: others.length + all.length === picked?.ids.length ? others : [...others, ...all] })
  }
  const list = rows.map((row, index) =>
    row.type.key === 'subsection' ? <Subsection key={row.id} row={row} index={index} group={sectionId} /> : <Activity key={row.id} row={row} index={index} group={sectionId} />,
  )
  return (
    <>
      {editing && picked && rows.length > 0 && (
        <LinkButton className="mt-2 text-sm" disabled={picked.kind === 'section' && picked.ids.length > 0} onClick={pickAll}>
          Select all in {nested ? 'subsection' : 'section'}
          <span className="sr-only">: {name}</span>
        </LinkButton>
      )}
      {editing ? (
        <SortableGroup id={sectionId} count={rows.length} type="activity" className="mt-3 space-y-2">
          {list}
        </SortableGroup>
      ) : (
        rows.length > 0 && <ul className="mt-3 space-y-2">{list}</ul>
      )}
      {editing && (
        <Button size="sm" icon="plus" className="mt-3 w-full" onClick={() => share({ dialog: { kind: 'add', sectionId, nested } })}>
          Activity or resource<span className="sr-only"> in {name}</span>
        </Button>
      )}
    </>
  )
}

type RowProps = { row: Row; index: number; group: number }

/** The list item of a row, which can be dragged while editing. */
function Item({ row, index, group, children }: RowProps & { children: (handle: ReactNode) => ReactNode }) {
  const { editing } = usePage()
  return editing ? (
    <SortableItem id={`activity-${row.id}`} index={index} group={group} type="activity" label={handleLabel(row.title)}>
      {children}
    </SortableItem>
  ) : (
    <li>{children(null)}</li>
  )
}

function Activity({ row, ...place }: RowProps) {
  const { courseId, contents, editing, act } = usePage()
  const { id, title, type, link, completion } = row
  const isDone = completion?.learner && completion.done
  const isTarget = useIsTarget(`activity-${id}`)
  const Inline = link && screensOf(type.key)?.inline
  return (
    <Item row={row} {...place}>
      {(handle) => (
        <div
          id={`activity-${id}`}
          data-outline
          style={row.indent ? { marginInlineStart: `${row.indent * 1.5}rem` } : undefined}
          className={cx(
            'scroll-mt-20 rounded-md border p-3',
            isTarget ? 'border-accent' : cx(isDone ? 'border-success-line' : 'border-line', link && !type.showsInline && 'hover:border-line-strong'),
            link && row.isVisible && 'bg-surface',
          )}
        >
          <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap sm:gap-3">
            <Pick kind="activity" id={id} label={`Select ${title}`} className={type.showsInline ? '' : 'mt-3'} />
            <Handle of={{ kind: 'activity', id, title }} className={cx('max-sm:hidden', !type.showsInline && 'mt-2')}>
              {handle}
            </Handle>
            {!type.showsInline && <ActivityIcon icon={type.icon} category={type.category} />}

            <div className="min-w-0 flex-1 basis-40 self-center">
              {type.showsInline ? (
                editing && (
                  <p className="text-sm text-muted">
                    {type.label}: {title}
                  </p>
                )
              ) : (
                <div className="wrap-anywhere">
                  <span className="sr-only">{type.label}: </span>
                  {editing ? (
                    <InlineName
                      key={title}
                      name={title}
                      to={`/activities/${id}`}
                      onSave={(name) => act(() => api.content.changeActivity.mutate({ activityId: id, title: name }))}
                    />
                  ) : link ? (
                    <TextLink {...(link.isPage ? { to: link.url } : { href: link.url })} newTab={link.newTab}>
                      {title}
                    </TextLink>
                  ) : (
                    title
                  )}
                </div>
              )}
              {type.showsInline && !link && !editing && <span className="wrap-anywhere">{title}</span>}
              {Inline && <InPlace load={Inline} activityId={id} courseId={courseId} />}

              <Badges row={row} />
              {row.dates && <ActivityDates dates={row.dates} late={completion?.learner && !completion.done} />}
              {/* A text area prints its own text. */}
              {row.intro && !(type.showsInline && Inline) && <Prose courseId={courseId} text={row.intro} className="mt-2" />}
              <Restricted reasons={row.reasons} locked={row.isLocked} />
            </div>

            <div className={cx('ms-auto flex shrink-0 items-center gap-1', !type.showsInline && 'min-h-12')}>
              <Completion activityId={id} title={title} completion={completion} />
              {editing && <ActivityMenu row={row} groupModeForced={contents.groupModeForced} courseId={courseId} onPage />}
            </div>
          </div>
        </div>
      )}
    </Item>
  )
}

function InPlace({ load, ...ids }: { load: Parameters<typeof lazily<{ activityId: number; courseId: number }>>[0]; activityId: number; courseId: number }) {
  const Inline = lazily(load)
  return (
    <Suspense>
      <Inline {...ids} />
    </Suspense>
  )
}

function Badges({ row }: { row: Row }) {
  if (!row.unread && row.isVisible && !row.isClosed && (row.groupMode ?? 'none') === 'none') return null
  return (
    <div className="flex flex-wrap gap-2">
      {row.unread > 0 && <Badge tone="info">{count(row.unread, 'unread post')}</Badge>}
      {!row.isVisible && <HiddenBadge />}
      {row.isClosed && <Badge>Closed</Badge>}
      {row.groupMode && row.groupMode !== 'none' && <Badge icon="user-group">{row.groupMode === 'separate' ? 'Separate groups' : 'Visible groups'}</Badge>}
    </div>
  )
}

/** A section inside a section: its own card with its own activities. */
function Subsection({ row, ...place }: RowProps) {
  const { courseId, contents, editing, collapse, act } = usePage()
  const { id, title, inside, isLocked } = row
  const isClosed = inside ? collapse.isClosed(inside.id) : false
  const isTarget = useIsTarget(`activity-${id}`)
  return (
    <Item row={row} {...place}>
      {(handle) => (
        <div
          id={`activity-${id}`}
          data-outline
          className={cx('scroll-mt-20 rounded-md border p-3', isTarget ? 'border-accent' : 'border-line', row.isVisible && !isLocked && 'bg-surface')}
        >
          <div className="flex items-start gap-2">
            <Pick kind="activity" id={id} label={`Select ${title}`} className="mt-1" />
            <Handle of={{ kind: 'activity', id, title }} className="max-sm:hidden">
              {handle}
            </Handle>
            {inside && (
              <Chevron
                isClosed={isClosed}
                onFlip={() => collapse.flip(inside.id)}
                controls={`subsection-${id}`}
                name={title}
                size={20}
                className="size-8 rounded-full bg-accent-soft text-accent-content"
              />
            )}
            <div className="min-w-0 flex-1 pt-0.5">
              <h3 className="text-base/7 font-bold wrap-anywhere">
                {editing ? <InlineName key={title} name={title} onSave={(name) => act(() => api.content.changeActivity.mutate({ activityId: id, title: name }))} /> : title}
              </h3>
              {!row.isVisible && <HiddenBadge />}
            </div>
            {editing && <ActivityMenu row={row} groupModeForced={contents.groupModeForced} courseId={courseId} onPage />}
          </div>
          <div id={`subsection-${id}`} hidden={isClosed}>
            <Restricted reasons={row.reasons} locked={isLocked} />
            {inside && !isLocked && <Rows sectionId={inside.id} name={title} rows={inside.activities} nested />}
          </div>
        </div>
      )}
    </Item>
  )
}
