import { useMutation } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { type Move, toast } from '../../ui/index.ts'
import { dropped, type Outline } from './dropped.ts'

/** The course page and the course index beside it show the same outline and change it in the same way. */

export type CourseContents = Answer['content']['course']
export type Section = CourseContents['sections'][number]
export type Row = Omit<Section['activities'][number], 'inside'> & Partial<Pick<Section['activities'][number], 'inside'>>
export type IndexContents = Answer['content']['index']
export type IndexSection = IndexContents['sections'][number]
export type IndexRow = Omit<IndexSection['activities'][number], 'inside'> & Partial<Pick<IndexSection['activities'][number], 'inside'>>

// ---- What both of them know besides the answers of the server

export type Dialog = { kind: 'add'; sectionId: number; nested: boolean } | { kind: 'settings'; sectionId: number } | { kind: 'move'; what: 'section' | 'activity'; ids: number[] }
type Shared = {
  /** The page draws the dialogs, the index can open them too. */
  dialog: Dialog | null
  /** An activity that was not deleted, and why. */
  kept: { id: number; because: 'inside' | 'missing' | 'work' } | null
  /** Read out by screen readers. */
  said: string
  /** What stands where one reads: "section-4", "activity-12". */
  seen: string | null
}

const nothing: Shared = { dialog: null, kept: null, said: '', seen: null }
let shared = nothing
const listeners = new Set<() => void>()
const listen = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function share(change: Partial<Shared>) {
  shared = { ...shared, ...change }
  for (const listener of listeners) listener()
}
export const forgetShared = () => share(nothing)
export const useShared = <Name extends keyof Shared>(name: Name): Shared[Name] => useSyncExternalStore(listen, () => shared[name])

/** Waits until the menu it was chosen from is closed, because that takes the focus back. */
export const openDialog = (dialog: Dialog) => setTimeout(() => share({ dialog }))

// ---- Changes

/** Changes something of the course: act(() => api.content.moveSection.mutate(...)). One after the other, in the order they were asked. */
export function useAct() {
  const { mutate } = useMutation({
    scope: { id: 'outline' },
    mutationFn: (work: () => Promise<unknown>) => work(),
    onError: (error) => {
      told.onError(error)
      // What was shown before the server agreed goes back.
      queryClient.invalidateQueries()
    },
  })
  return mutate
}

/** Shows a change on the page and in the index before the server has answered. */
function showNow(courseId: number, change: <Shown extends Outline>(shown: Shown) => Shown) {
  const [page, index] = [trpc.content.course.queryKey({ courseId }), trpc.content.index.queryKey({ courseId })]
  for (const queryKey of [page, index]) queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(page, (shown) => shown && change(shown))
  queryClient.setQueryData(index, (shown) => shown && change(shown))
}

/** For <Sortables onMove>. The ids there are "section-4" and "activity-12"; the group of an activity is the section it is in. */
export function useDrop(courseId: number, sections: Outline['sections'], isSubsection: (activityId: number) => boolean) {
  const act = useAct()
  return (move: Move) => {
    const id = Number(String(move.id).split('-')[1])
    if (move.type === 'section') act(() => api.content.placeSection.mutate({ sectionId: id, position: move.to.index + 1 }))
    else {
      const sectionId = Number(move.to.group)
      if (isSubsection(id) && !sections.some((section) => section.id === sectionId)) return toast('A subsection cannot go inside another subsection.', 'danger')
      act(() => api.content.placeActivity.mutate({ activityId: id, sectionId, position: move.to.index }))
    }
    showNow(courseId, (shown) => dropped(shown, move))
  }
}

/** Which sections, and insides of subsections, this person closed. */
export function useCollapse(courseId: number, collapsed: number[]) {
  // No mutation of the page: nothing else on it depends on this.
  const keep = (ids: number[]) => {
    showNow(courseId, (shown) => ({ ...shown, collapsed: ids }))
    api.content.collapse.mutate({ courseId, ids }).catch(told.onError)
  }
  const isClosed = (id: number) => collapsed.includes(id)
  return {
    isClosed,
    flip: (id: number) => keep(isClosed(id) ? collapsed.filter((other) => other !== id) : [...collapsed, id]),
    /** False when they were open already. */
    open(ids: number[]): boolean {
      const some = ids.some(isClosed)
      if (some) keep(collapsed.filter((id) => !ids.includes(id)))
      return some
    },
    /** Closes them all, or opens them when none is open. */
    flipAll(ids: number[]) {
      const others = collapsed.filter((id) => !ids.includes(id))
      keep(ids.every(isClosed) ? others : [...others, ...ids])
    },
  }
}
