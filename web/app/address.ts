import { useEffect, useRef } from 'react'
import { useLocation, useParams } from 'react-router'

/** A number in the address: useNumber('activity') on '/activities/:activity'. Anything else is 0, which the server answers with a 404. */
export function useNumber(name: string): number {
  const text = useParams()[name] ?? ''
  return /^\d{1,15}$/.test(text) ? Number(text) : 0
}

/** Goes to what stands behind the # of the address, once it is drawn: the browser itself looks before there is anything. Call it where the answer of the server is read. */
export function useHashTarget(): void {
  const { hash, key } = useLocation()
  const been = useRef<string>(undefined)
  // After every drawing, because nothing else says when the target is there.
  useEffect(() => {
    if (!hash || been.current === key) return
    const target = document.getElementById(hash.slice(1))
    if (!target) return
    been.current = key
    target.scrollIntoView()
  })
}
