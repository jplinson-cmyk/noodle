import { createContext, type ReactNode, use, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Drawer } from './drawer.tsx'

type Frame = {
  courseId?: number
  activityId?: number | null
  /** Shows the Edit mode switch. Without it, who may change the course gets it. */
  canEdit?: boolean
}
type State = Frame & { left?: boolean }

const Setting = createContext<(change: (now: State) => State) => void>(() => {})
const Current = createContext<Frame>({})
const Root = createContext<HTMLElement | null>(null)

/**
 * What a page of a course tells the frame around it: useFrame({ courseId }), or useFrame({ courseId: activity.data?.courseId, activityId }).
 * The frame then shows the course index, the notices of the course and the Edit mode switch. While courseId is undefined because the
 * data is on its way, the frame of the page before stays, so the course index does not flicker.
 */
export function useFrame({ courseId, activityId = null, canEdit }: Frame) {
  const set = use(Setting)
  // Layout effects: the cleaning of the old page and the first of the new one are one step, without a picture in between.
  useLayoutEffect(() => {
    set((now) => (courseId === undefined ? { ...now, left: false } : { courseId, activityId, canEdit }))
  }, [set, courseId, activityId, canEdit])
  useLayoutEffect(() => () => set((now) => ({ ...now, left: true })), [set])
}

/** For a page without a course where people may edit, such as the Dashboard: <CanEdit />. */
export function CanEdit() {
  const set = use(Setting)
  useLayoutEffect(() => {
    set(() => ({ canEdit: true }))
    return () => set((now) => ({ ...now, left: true }))
  }, [set])
  return null
}

export const useCurrentFrame = () => use(Current)

export function FrameProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({})
  const current = useMemo<Frame>(() => (state.left ? {} : { courseId: state.courseId, activityId: state.activityId, canEdit: state.canEdit }), [state])
  return (
    <Setting value={setState}>
      <Current value={current}>{children}</Current>
    </Setting>
  )
}

export function FrameRoot({ element, children }: { element: HTMLElement | null; children: ReactNode }) {
  return <Root value={element}>{children}</Root>
}

/** The drawer at the right with blocks. What a page puts in here stands beside its column. open: how it starts for who never touched it. */
export function BlockDrawer({ open = false, header, children }: { open?: boolean; header?: ReactNode; children: ReactNode }) {
  const root = use(Root)
  return root
    ? createPortal(
        <Drawer side="end" label="block drawer" open={open} header={header}>
          {children}
        </Drawer>,
        root,
      )
    : null
}

/** Keeps the contents of <StickyFooter> in line with the page column. */
export function useColumn(main: HTMLElement | null) {
  useEffect(() => {
    if (!main) return
    const align = () => {
      const { left, width } = main.getBoundingClientRect()
      document.documentElement.style.setProperty('--column-start', `${left}px`)
      document.documentElement.style.setProperty('--column-width', `${width}px`)
    }
    // The body too: a drawer moves the column without changing its width.
    const observer = new ResizeObserver(align)
    observer.observe(main)
    observer.observe(document.body)
    addEventListener('drawer-changed', align)
    return () => {
      observer.disconnect()
      removeEventListener('drawer-changed', align)
    }
  }, [main])
}
