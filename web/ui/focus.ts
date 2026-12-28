import { useRef } from 'react'

/** What is still there after a dialog. A menu closes when one of its lines is chosen, so for a line that is the button of the menu. */
export function lastingFocus(element = document.activeElement): HTMLElement | null {
  const menu = element?.closest('[role=menu]')
  return menu ? lastingFocus(document.getElementById(menu.getAttribute('aria-labelledby') ?? '')) : (element as HTMLElement | null)
}

/** For the onCloseAutoFocus of a dialog that no trigger opens: the focus goes back to where it was. Radix knows only the trigger. */
export function useFocusBack(open: boolean): (event: Event) => void {
  const before = useRef<HTMLElement | null>(null)
  const was = useRef(false)
  // While drawing, because a field with autoFocus takes the focus before any effect.
  if (open !== was.current) {
    was.current = open
    if (open) before.current = lastingFocus()
  }
  return (event) => {
    event.preventDefault()
    before.current?.focus()
  }
}
