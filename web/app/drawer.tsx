import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icon.tsx'

const beside = matchMedia('(min-width: 62rem)')
const roomForTwo = matchMedia('(min-width: 87.5rem)')
const focusable = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]'

/**
 * A panel beside the page column: start for the course index, end for blocks.
 * From 992px it is part of the page and its state is remembered. Below that it opens over the page.
 */
export function Drawer({ side, label, open: starts, header, children }: { side: 'start' | 'end'; label: string; open: boolean; header?: ReactNode; children: ReactNode }) {
  const key = `drawer-${side}`
  const startsOpen = () => {
    if (!beside.matches) return false
    const other = document.querySelector(`.drawer-${side === 'start' ? 'end' : 'start'}[data-open]`)
    if (other && !roomForTwo.matches) return false
    try {
      const saved = localStorage.getItem(key)
      return saved === null ? starts : saved === 'open'
    } catch {
      return starts
    }
  }
  const [open, setOpen] = useState(startsOpen)
  const [over, setOver] = useState(!beside.matches)
  const opener = useRef<HTMLButtonElement>(null)
  const closer = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const name = label[0]?.toUpperCase() + label.slice(1)

  // StartsOpen reads the window and the storage, not the page
  useEffect(() => {
    const resized = () => {
      setOver(!beside.matches)
      setOpen(startsOpen())
    }
    // Between 992 and 1400px there is room for one drawer.
    const makeRoom = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== side && !roomForTwo.matches) setOpen(false)
    }
    beside.addEventListener('change', resized)
    addEventListener('drawer-opened', makeRoom)
    return () => {
      beside.removeEventListener('change', resized)
      removeEventListener('drawer-opened', makeRoom)
    }
  }, [side, starts])

  // Tells the sticky footer that the column has moved
  useLayoutEffect(() => {
    dispatchEvent(new Event('drawer-changed'))
    return () => void setTimeout(() => dispatchEvent(new Event('drawer-changed')))
  }, [open, over])

  const change = (next: boolean) => {
    setOpen(next)
    if (!over) {
      try {
        localStorage.setItem(key, next ? 'open' : 'closed')
      } catch {
        // The browser blocks storage: the drawer opens as usual next time.
      }
      if (next) dispatchEvent(new CustomEvent('drawer-opened', { detail: side }))
    }
    setTimeout(() => (next ? closer : opener).current?.focus())
  }

  /** Over the page it is a dialog: Tab stays inside, Escape closes it. */
  const keys = (event: KeyboardEvent) => {
    if (!over || event.defaultPrevented) return
    if (event.key === 'Escape') return change(false)
    if (event.key !== 'Tab') return
    const all = [...(panel.current?.querySelectorAll<HTMLElement>(focusable) ?? [])].filter((one) => one.checkVisibility())
    const [first, last] = [all[0], all.at(-1)]
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault()
      ;(event.shiftKey ? last : first)?.focus()
    }
  }

  return (
    <div className={`drawer drawer-${side}`} data-open={open || undefined}>
      <button ref={opener} type="button" className="drawer-open-button" onClick={() => change(true)} aria-controls={key} aria-expanded={false} aria-label={`Open ${label}`}>
        <Icon name={side === 'start' ? 'list-bullet' : 'chevron-left'} size={20} />
      </button>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse; the panel has a button and Escape */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the same */}
      <div className="drawer-backdrop" data-holds-page={(open && over) || undefined} onClick={() => change(false)} />
      <aside ref={panel} id={key} className="drawer-panel" aria-label={name} {...(over && open ? { role: 'dialog', 'aria-modal': true } : {})} onKeyDown={keys}>
        <div className={`flex items-center gap-2 px-4 pt-3 ${side === 'start' ? 'flex-row' : 'flex-row-reverse'}`}>
          <div className="min-w-0 flex-1">{header}</div>
          <button ref={closer} type="button" className="topbar-icon" onClick={() => change(false)} aria-controls={key} aria-expanded aria-label={`Close ${label}`}>
            <Icon name={side === 'start' ? 'chevron-left' : 'chevron-right'} size={20} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </aside>
    </div>
  )
}
