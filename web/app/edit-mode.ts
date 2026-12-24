import { useSyncExternalStore } from 'react'

const key = 'noodle.edit'
const listeners = new Set<() => void>()
const read = () => {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

export function setEditMode(on: boolean) {
  try {
    if (on) sessionStorage.setItem(key, '1')
    else sessionStorage.removeItem(key)
  } catch {
    // The browser blocks storage, and with it the switch.
  }
  for (const listener of listeners) listener()
}

/**
 * The "Edit mode" switch in the top bar, one for the whole visit. Everyone may edit their own Dashboard, so this alone never proves
 * that somebody may edit a course: show course controls with editing && course.canEdit.
 */
export const useEditMode = (): boolean =>
  useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, read)
