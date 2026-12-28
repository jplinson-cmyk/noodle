import { useQuery } from '@tanstack/react-query'
import { type MouseEvent, type ReactNode, useEffect } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { useEditMode } from '../../app/edit-mode.ts'
import { Alert, cx, Icon, SortableGroup, SortableItem, Sortables } from '../../ui/index.ts'
import { ActivityMenu, Chevron, CollapseAll, Said, SectionMenu } from './controls.tsx'
import { type IndexContents, type IndexRow, type IndexSection, openDialog, share, useCollapse, useDrop, useShared } from './outline.ts'

type IndexProps = { courseId: number; activityId?: number | null }

/** Sections and activities, in the left drawer. Closed sections are the same ones as on the course page. */
export default function CourseIndex(props: IndexProps) {
  const { courseId } = props
  const contents = useQuery(trpc.content.index.queryOptions({ courseId })).data
  const canEdit = useCourse(courseId).data?.canEdit ?? false
  const editing = useEditMode() && canEdit
  // Whoever may not see the course has nothing to see here, and the page says why.
  return contents ? <Index {...props} contents={contents} editing={editing} /> : null
}

/** On a phone the drawer lies over the page: a link or a dialog of the page needs it out of the way. Escape closes it only there. */
function leaveDrawer(event: MouseEvent<HTMLElement>) {
  if ((event.target as Element).closest('a, [data-dialog]')) event.currentTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

type Around = { courseId: number; activityId: number | null; contents: IndexContents; editing: boolean; onPage: boolean; collapse: ReturnType<typeof useCollapse> }

function Index({ courseId, activityId = null, contents, editing }: IndexProps & { contents: IndexContents; editing: boolean }) {
  const { sections } = contents
  const onPage = useLocation().pathname === `/courses/${courseId}`
  const collapse = useCollapse(courseId, contents.collapsed)
  const rows: IndexRow[] = sections.flatMap((section) => section.activities)
  const drop = useDrop(courseId, sections, (id) => rows.some((row) => row.id === id && row.inside))
  const general = sections.filter((section) => section.isGeneral && (editing || section.activities.length > 0))
  const rest = sections.filter((section) => !section.isGeneral)
  const around: Around = { courseId, activityId, contents, editing, onPage, collapse }
  const list = (
    <>
      <ul>
        {general.map((section) => (
          <li key={section.id} className="mb-2">
            <SectionRow section={section} {...around} handle={null} />
          </li>
        ))}
      </ul>
      <ul>
        {rest.map((section, index) => (
          <Item key={section.id} id={`section-${section.id}`} index={index} group="sections" type="section" label={`section ${section.title}`} editing={editing} className="mb-2">
            {(handle) => <SectionRow section={section} {...around} handle={handle} />}
          </Item>
        ))}
      </ul>
    </>
  )
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click too
    <nav aria-label="Course index" onClick={leaveDrawer}>
      {/* The course page says these itself. */}
      {!onPage && editing && (
        <>
          <Said />
          <Kept rows={rows.flatMap((row) => [row, ...(row.inside?.activities ?? [])])} />
        </>
      )}
      {rest.length > 0 && (
        <p className="mb-1 text-end text-sm">
          <CollapseAll ids={rest.map((section) => section.id)} collapse={collapse} />
        </p>
      )}
      {sections.length === 0 && <p className="text-sm text-muted">Nothing here yet.</p>}
      {editing ? <Sortables onMove={drop}>{list}</Sortables> : list}
    </nav>
  )
}

function Kept({ rows }: { rows: IndexRow[] }) {
  const kept = useShared('kept')
  useEffect(() => () => share({ kept: null, said: '' }), [])
  const row = kept && rows.find((row) => row.id === kept.id)
  if (!row) return null
  return (
    <Alert tone="warning" role="alert" className="mb-2">
      {row.title} was not deleted, because there is still something in it. You can hide it instead.
    </Alert>
  )
}

/** Can be dragged while editing. */
function Item({ editing, children, ...props }: { editing: boolean } & Parameters<typeof SortableItem>[0]) {
  return editing ? <SortableItem {...props}>{children}</SortableItem> : <li className={props.className}>{children(null)}</li>
}

/** here: this is the page that is open. seen: this is what one reads on the course page. */
const look = (here: boolean, seen: boolean) =>
  cx(
    'index-row flex items-center gap-1 rounded-sm border-s-4 pe-1',
    here ? 'border-accent bg-accent-soft font-bold' : cx(seen ? 'border-accent font-bold' : 'border-transparent', 'hover:bg-sunk-strong'),
  )
const name = 'min-w-0 flex-1 rounded-sm py-1.5 wrap-anywhere'

/** An icon, with what it means for screen readers. */
const Sign = ({ icon, children }: { icon: 'eye-slash' | 'lock-closed'; children: ReactNode }) => (
  <>
    <Icon name={icon} size={16} className="text-muted" />
    <span className="sr-only">{children}</span>
  </>
)

function SectionRow({ section, handle, ...around }: Around & { section: IndexSection; handle: ReactNode }) {
  const { courseId, activityId, contents, editing, onPage, collapse } = around
  const { id, title, isGeneral, isVisible } = section
  const isSeen = useShared('seen') === `section-${id}`
  const isAlone = useSearchParams()[0].get('section') === String(id) && activityId === null
  const isClosed = !isGeneral && collapse.isClosed(id)
  return (
    <>
      <div className={look(isAlone, isSeen)}>
        {isGeneral ? (
          <span className="size-7 shrink-0" />
        ) : (
          <Chevron isClosed={isClosed} onFlip={() => collapse.flip(id)} controls={`index-${id}`} name={title} size={16} className="size-7 rounded-sm" />
        )}
        <Link
          to={contents.oneSection && !isGeneral ? `/courses/${courseId}?section=${id}` : `/courses/${courseId}#section-${id}`}
          aria-current={isAlone ? 'page' : undefined}
          className={cx(name, (!isVisible || section.isLocked) && 'text-muted')}
        >
          {title}
          {section.isCurrent && <span className="sr-only"> (current section)</span>}
        </Link>
        {!isVisible ? <Sign icon="eye-slash">Hidden from students</Sign> : section.isRestricted && <Sign icon="lock-closed">Restricted</Sign>}
        {editing && (
          <span className="index-tools">
            {handle && <span className="max-sm:hidden">{handle}</span>}
            {onPage && (
              <button
                type="button"
                data-dialog
                onClick={() => openDialog({ kind: 'add', sectionId: id, nested: false })}
                aria-label={`Add an activity or resource in ${title}`}
                className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted hover:text-ink"
              >
                <Icon name="plus" size={16} />
              </button>
            )}
            <SectionMenu section={section} isWeekly={contents.isWeekly} courseId={courseId} onPage={onPage} />
          </span>
        )}
      </div>
      <div id={`index-${id}`} hidden={isClosed}>
        <Rows sectionId={id} rows={section.activities} {...around} />
      </div>
    </>
  )
}

function Rows({ sectionId, rows, ...around }: Around & { sectionId: number; rows: IndexRow[] }) {
  const list = rows.map((row, index) => (
    <Item key={row.id} id={`activity-${row.id}`} index={index} group={sectionId} type="activity" label={row.title} editing={around.editing}>
      {(handle) => <ActivityRow row={row} handle={handle} {...around} />}
    </Item>
  ))
  if (!around.editing) return <ul className="ms-4">{list}</ul>
  return (
    <SortableGroup id={sectionId} count={rows.length} type="activity" className="ms-4 min-h-4!">
      {list}
    </SortableGroup>
  )
}

function ActivityRow({ row, handle, ...around }: Around & { row: IndexRow; handle: ReactNode }) {
  const { courseId, activityId, contents, editing, onPage, collapse } = around
  const { id, title, link, inside, isVisible } = row
  const isSeen = useShared('seen') === `activity-${id}`
  const isHere = activityId === id
  const isClosed = inside ? collapse.isClosed(inside.id) : false
  const props = { 'aria-current': isHere ? ('page' as const) : undefined, className: cx(name, !isVisible && 'text-muted') }
  return (
    <>
      <div className={look(isHere, isSeen)}>
        {inside ? (
          <Chevron isClosed={isClosed} onFlip={() => collapse.flip(inside.id)} controls={`index-${inside.id}`} name={title} size={16} className="size-7 rounded-sm" />
        ) : (
          <span className="flex size-5 shrink-0 items-center justify-center">
            <Done completion={row.completion} />
          </span>
        )}
        {!link ? (
          <span className={cx(name, 'text-muted')}>{title}</span>
        ) : link.isPage || editing ? (
          <Link to={link.isPage ? link.url : `/activities/${id}`} {...props}>
            {title}
          </Link>
        ) : (
          <a href={link.url} {...props}>
            {title}
          </a>
        )}
        {!isVisible ? <Sign icon="eye-slash">Hidden from students</Sign> : !link && <Sign icon="lock-closed">Not available yet</Sign>}
        {editing && (
          <span className="index-tools">
            {handle && <span className="max-sm:hidden">{handle}</span>}
            <ActivityMenu row={row} groupModeForced={contents.groupModeForced} courseId={courseId} onPage={onPage} />
          </span>
        )}
      </div>
      {inside && (
        <div id={`index-${inside.id}`} hidden={isClosed}>
          <Rows sectionId={inside.id} rows={inside.activities} {...around} />
        </div>
      )}
    </>
  )
}

/** Only for whoever has something to finish. */
function Done({ completion }: { completion: IndexRow['completion'] }) {
  if (!completion?.learner) return null
  const { done, failed } = completion
  return (
    <>
      {done || failed ? (
        <Icon name={done ? 'check-circle' : 'x-circle'} size={16} className={done ? 'text-success-strong' : 'text-danger-strong'} />
      ) : (
        <span className="size-3 rounded-full border-2 border-line-strong" />
      )}
      <span className="sr-only">{done ? 'Done:' : failed ? 'Failed:' : 'To do:'}</span>
    </>
  )
}
