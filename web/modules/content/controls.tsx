import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { type GroupMode, groupModeLabels } from '../../../shared/course.ts'
import { api } from '../../app/api.ts'
import { useCurrentFrame } from '../../app/frame.tsx'
import { Button, cx, Icon, LinkButton, Menu, MenuChoice, MenuItem, MenuMore, MenuSeparator, TextLink, toast } from '../../ui/index.ts'
import { type IndexRow, type IndexSection, openDialog, share, useAct, type useCollapse, useShared } from './outline.ts'

/** What the course page and the course index both have to press. */

// ---- Open and closed

/** The round button that closes and opens a section or subsection. controls: the id of what it hides. */
export function Chevron({
  isClosed,
  onFlip,
  controls,
  name,
  size,
  className,
}: {
  isClosed: boolean
  onFlip: () => void
  controls: string
  name: string
  size: 16 | 20
  className: string
}) {
  return (
    <button
      type="button"
      onClick={onFlip}
      aria-expanded={!isClosed}
      aria-controls={controls}
      aria-label={name}
      className={cx('flex shrink-0 items-center justify-center', className)}
    >
      <Icon name="chevron-down" size={size} className={cx('transition-transform', isClosed && '-rotate-90 rtl:rotate-90')} />
    </button>
  )
}

export function CollapseAll({ ids, collapse }: { ids: number[]; collapse: ReturnType<typeof useCollapse> }) {
  if (ids.length === 0) return null
  return <LinkButton onClick={() => collapse.flipAll(ids)}>{ids.every(collapse.isClosed) ? 'Expand all' : 'Collapse all'}</LinkButton>
}

/** Read out by screen readers after a change. */
export const Said = () => (
  <p className="sr-only" role="status">
    {useShared('said')}
  </p>
)

// ---- The menus of a section and of an activity. onPage: the dialogs are there.

type MenuOf<Thing> = Thing & { courseId: number; onPage: boolean }

const Dots = ({ label }: { label: string }) => <Button size="sm" variant="ghost" icon="ellipsis-vertical" aria-label={label} />

function CopyLink({ to }: { to: string }) {
  const copy = () =>
    // Not there on an address without https.
    Promise.resolve(navigator.clipboard?.writeText(location.origin + to) ?? Promise.reject()).then(
      () => toast('Link copied.', 'success'),
      () => toast('This browser did not let us copy the link.', 'danger'),
    )
  return (
    <MenuItem icon="link" onSelect={copy}>
      Copy link
    </MenuItem>
  )
}

export function ActivityMenu({ row, groupModeForced, courseId, onPage }: MenuOf<{ row: IndexRow; groupModeForced: boolean }>) {
  const act = useAct()
  const navigate = useNavigate()
  const open = useCurrentFrame().activityId
  const { id: activityId, title, type, isVisible, indent } = row
  const isSubsection = type.key === 'subsection'
  const change = (values: { is_visible?: boolean; indent?: number; group_mode?: GroupMode }) => act(() => api.content.changeActivity.mutate({ activityId, ...values }))

  const remove = () =>
    act(async () => {
      const { kept } = await api.content.deleteActivity.mutate({ activityId })
      share({ kept: kept && { id: activityId, because: kept } })
      if (kept) toast(`${title} was not deleted, because there is still something in it. You can hide it instead.`, 'danger')
      else if (open === activityId) navigate(`/courses/${courseId}`)
    })

  return (
    <Menu trigger={Dots({ label: `Options for ${title}` })}>
      {!type.missing && (
        <MenuItem icon="cog-6-tooth" to={`/activities/${activityId}/edit`}>
          Edit settings
        </MenuItem>
      )}
      {onPage && (
        <MenuItem icon="arrows-up-down" onSelect={() => openDialog({ kind: 'move', what: 'activity', ids: [activityId] })}>
          Move
        </MenuItem>
      )}
      {!isSubsection && indent < 5 && (
        <MenuItem icon="arrow-right" onSelect={() => change({ indent: indent + 1 })}>
          Move right
        </MenuItem>
      )}
      {!isSubsection && indent > 0 && (
        <MenuItem icon="arrow-left" onSelect={() => change({ indent: indent - 1 })}>
          Move left
        </MenuItem>
      )}
      <MenuItem icon={isVisible ? 'eye-slash' : 'eye'} onSelect={() => change({ is_visible: !isVisible })}>
        {isVisible ? 'Hide' : 'Show'}
      </MenuItem>
      {!type.missing && (
        <MenuItem
          icon="document-duplicate"
          onSelect={() =>
            act(async () => {
              const copy = await api.content.duplicateActivity.mutate({ activityId })
              share({ said: `${copy.title} duplicated.` })
            })
          }
        >
          Duplicate
        </MenuItem>
      )}
      {row.groupMode && !groupModeForced && (
        <MenuMore label="Group mode" icon="user-group">
          <MenuChoice value={row.groupMode} options={groupModeLabels} onChange={(mode) => change({ group_mode: mode as GroupMode })} />
        </MenuMore>
      )}
      <CopyLink to={isSubsection ? `/courses/${courseId}#activity-${activityId}` : `/activities/${activityId}`} />
      <MenuSeparator />
      <MenuItem icon="trash" danger confirm={`Delete ${title}? You can restore it later.`} onSelect={remove}>
        Delete
      </MenuItem>
    </Menu>
  )
}

export function SectionMenu({ section, isWeekly, courseId, onPage }: MenuOf<{ section: Omit<IndexSection, 'activities'>; isWeekly: boolean }>) {
  const act = useAct()
  const { id: sectionId, title, isGeneral, isVisible, isHighlighted } = section
  const change = (values: { is_visible?: boolean; is_highlighted?: boolean }) => act(() => api.content.changeSection.mutate({ sectionId, ...values }))

  return (
    <Menu trigger={Dots({ label: `Options for section ${title}` })}>
      {onPage && (
        <MenuItem icon="cog-6-tooth" onSelect={() => openDialog({ kind: 'settings', sectionId })}>
          Edit settings
        </MenuItem>
      )}
      {!isGeneral && (
        <>
          {/* In a weekly course the week that stands out is this one. */}
          {!isWeekly && (
            <MenuItem icon="light-bulb" onSelect={() => change({ is_highlighted: !isHighlighted })}>
              {isHighlighted ? 'Remove highlight' : 'Highlight'}
            </MenuItem>
          )}
          {onPage && (
            <MenuItem icon="arrows-up-down" onSelect={() => openDialog({ kind: 'move', what: 'section', ids: [sectionId] })}>
              Move
            </MenuItem>
          )}
          <MenuItem icon={isVisible ? 'eye-slash' : 'eye'} onSelect={() => change({ is_visible: !isVisible })}>
            {isVisible ? 'Hide' : 'Show'}
          </MenuItem>
          <MenuItem
            icon="document-duplicate"
            onSelect={() =>
              act(async () => {
                const copy = await api.content.duplicateSection.mutate({ sectionId })
                share({ said: `${copy.title} duplicated.` })
              })
            }
          >
            Duplicate
          </MenuItem>
        </>
      )}
      <CopyLink to={`/courses/${courseId}?section=${sectionId}`} />
      {!isGeneral && (
        <>
          <MenuSeparator />
          <MenuItem icon="trash" danger confirm="Delete this section? You can restore it later." onSelect={() => act(() => api.content.deleteSection.mutate({ sectionId }))}>
            Delete
          </MenuItem>
        </>
      )}
    </Menu>
  )
}

/** The handle with the arrow keys: up and down move the thing at once, without picking it up first. */
export function Handle({ of, className, children }: { of: { kind: 'section' | 'activity'; id: number; title: string }; className?: string; children: ReactNode }) {
  const act = useAct()
  if (children === null) return null
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowUp: -1 as const, ArrowDown: 1 as const }[event.key]
    // Once it is picked up with Space, the arrows are for the drag.
    if (!step || (event.target as Element).closest('[data-dnd-dragging]')) return
    event.preventDefault()
    act(async () => {
      if (of.kind === 'section') await api.content.moveSection.mutate({ sectionId: of.id, step })
      else await api.content.moveActivity.mutate({ activityId: of.id, step })
      share({ said: `${of.title} moved ${step < 0 ? 'up' : 'down'}.` })
      refocus = `${of.kind}-${of.id}`
    })
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the button inside takes the keys
    <span data-handle className={className} onKeyDown={keys}>
      {children}
    </span>
  )
}

/** What was moved with the keys. Its row is drawn anew somewhere else, and the focus goes with it. */
let refocus: string | null = null
export function focusMoved() {
  if (refocus) document.querySelector<HTMLElement>(`#${refocus} [data-handle] button`)?.focus()
  refocus = null
}

/** A name with a pencil: Enter or leaving the field saves a changed name, Escape leaves it as it was. */
export function InlineName({ name, to, onSave }: { name: string; to?: string; onSave: (name: string) => void }) {
  const [typing, setTyping] = useState(false)
  const pencil = useRef<HTMLButtonElement>(null)

  if (typing) {
    const close = (typed?: string) => {
      setTyping(false)
      if (typed !== undefined && typed !== name) onSave(typed)
    }
    return (
      <input
        type="text"
        // biome-ignore lint/a11y/noAutofocus: the pencil was pressed to type here
        autoFocus
        defaultValue={name}
        maxLength={200}
        enterKeyHint="done"
        aria-label={`New name for ${name}`}
        className="w-72 max-w-full rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-base font-normal"
        onFocus={(event) => event.target.select()}
        onBlur={(event) => close(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
          event.preventDefault()
          event.stopPropagation()
          close(event.key === 'Enter' ? event.currentTarget.value : undefined)
          setTimeout(() => pencil.current?.focus())
        }}
      />
    )
  }
  return (
    <span className="inline-flex max-w-full items-start gap-1">
      <span className="min-w-0">{to ? <TextLink to={to}>{name}</TextLink> : name}</span>
      <button
        type="button"
        ref={pencil}
        onClick={() => setTyping(true)}
        aria-label={`Rename ${name}`}
        className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted hover:text-ink max-sm:-my-2 max-sm:size-11"
      >
        <Icon name="pencil" size={16} />
      </button>
    </span>
  )
}
