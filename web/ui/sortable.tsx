import { DragDropProvider, useDragDropManager, useDroppable } from '@dnd-kit/react'
import { isSortable, useSortable } from '@dnd-kit/react/sortable'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'

type Id = string | number
export type Move = { id: Id; type: string; from: { group: Id | undefined; index: number }; to: { group: Id | undefined; index: number } }

/**
 * For things that move between several lists, such as the activities of the sections of a course: a <SortableGroup> for each list,
 * with <SortableItem>s in it. The caller changes its own list in onMove, or the thing goes back. For one plain list use <SortableList>.
 */
export function Sortables({ onMove, children }: { onMove: (move: Move) => void; children: ReactNode }) {
  const home = useRef<{ parent: Node; before: Node | null } | null>(null)
  return (
    <DragDropProvider
      onDragStart={({ operation: { source } }) => {
        const element = isSortable(source) ? source.element : null
        home.current = element?.parentNode ? { parent: element.parentNode, before: element.nextSibling } : null
      }}
      onDragEnd={({ canceled, operation: { source, target } }) => {
        if (!isSortable(source)) return
        const { id, element, initialIndex, initialGroup } = source
        const type = String(source.type ?? '')
        const empty = target && !isSortable(target) ? (target.data as { group: Id }) : null
        const { group, index } = empty ? { group: empty.group, index: 0 } : source
        // The package has moved the element itself into the other list. React takes it away where it once put it, so it goes home first.
        const { parent, before } = home.current ?? {}
        if (element && parent && element.parentNode !== parent) parent.insertBefore(element, before?.parentNode === parent ? before : null)
        if (canceled || (index === initialIndex && group === initialGroup)) return
        onMove({ id, type, from: { group: initialGroup, index: initialIndex }, to: { group, index } })
      }}
    >
      <NoStyleElements />
      {children}
    </DragDropProvider>
  )
}

/** The package writes style elements into the page. The Content-Security-Policy refuses them, and each time says so; web/styles/drag.css has the rules. */
function NoStyleElements() {
  const manager = useDragDropManager()
  useEffect(() => manager?.plugins.find((plugin) => 'registeredRules' in plugin)?.destroy(), [manager])
  return null
}

/** One of several lists. While it is empty it takes things too. count: how many it holds. type: that of its items. */
export function SortableGroup({ id, count, type = 'item', className, children }: { id: Id; count: number; type?: string; className?: string; children: ReactNode }) {
  const { ref, isDropTarget } = useDroppable({ id: `group ${id}`, accept: type, data: { group: id }, disabled: count > 0 })
  return (
    <ul ref={ref} className={cx('min-h-10 rounded-md', isDropTarget && 'bg-accent-soft', className)}>
      {children}
    </ul>
  )
}

/**
 * children gets the handle to put somewhere in it. Keyboard: Tab to the handle, Space to pick up, arrows to move, Space to drop, Escape to put back.
 * type and accept say what may lie among what: an activity never lands between two sections.
 */
export function SortableItem({
  id,
  index,
  group,
  type = 'item',
  label,
  disabled,
  as: Tag = 'li',
  className,
  children,
}: {
  id: Id
  index: number
  group?: Id
  type?: string
  /** The name of the thing, for the handle. */
  label: string
  disabled?: boolean
  as?: 'li' | 'div' | 'tr' | 'section'
  className?: string
  children: (handle: ReactNode) => ReactNode
}) {
  const { ref, handleRef, isDragging } = useSortable({ id, index, group, type, accept: type, disabled })
  const handle = disabled ? null : (
    <button
      ref={handleRef}
      type="button"
      aria-label={`Move ${label}`}
      title="Drag to move"
      className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-muted hover:bg-sunk-strong hover:text-ink"
    >
      <Icon name="arrows-up-down" size={16} />
    </button>
  )
  return (
    <Tag ref={ref} className={cx(className, isDragging && 'opacity-80')}>
      {children(handle)}
    </Tag>
  )
}

/** One list that people put in order. onSort gets all ids in their new order; the list shows it at once and follows items again when they change. */
export function SortableList<Item>({
  items,
  idOf,
  labelOf,
  onSort,
  disabled,
  className,
  itemClass,
  children,
}: {
  items: Item[]
  idOf: (item: Item) => Id
  labelOf: (item: Item) => string
  onSort: (ids: Id[], moved: Move) => void
  disabled?: boolean
  className?: string
  itemClass?: string
  children: (item: Item, handle: ReactNode, index: number) => ReactNode
}) {
  const [now, setNow] = useState(items)
  useEffect(() => setNow(items), [items])
  return (
    <Sortables
      onMove={(move) => {
        const next = now.filter((item) => idOf(item) !== move.id)
        const moved = now.find((item) => idOf(item) === move.id)
        if (moved === undefined) return
        next.splice(move.to.index, 0, moved)
        setNow(next)
        onSort(next.map(idOf), move)
      }}
    >
      <ul className={className}>
        {now.map((item, index) => (
          <SortableItem key={idOf(item)} id={idOf(item)} index={index} label={labelOf(item)} disabled={disabled} className={itemClass}>
            {(handle) => children(item, handle, index)}
          </SortableItem>
        ))}
      </ul>
    </Sortables>
  )
}
