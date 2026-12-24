import { useSuspenseQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { toast } from '../ui/toast.tsx'
import { api, queryClient, trpc } from './api.ts'
import { setEditMode } from './edit-mode.ts'
import { failure } from './failure.ts'

export const startQuery = trpc.core.start.queryOptions(undefined, { staleTime: 60_000 })

/** The site, who is logged in, and their menu. The router waits for it once, so every page has it. */
export const useStart = () => useSuspenseQuery(startQuery).data
export const useSite = () => useStart().site
/** Who is logged in, or null. */
export const useCurrentPerson = () => useStart().person

/** For pages that only somebody who is logged in gets to. */
export function usePerson() {
  const person = useCurrentPerson()
  if (!person) throw new Error('Nobody is logged in.')
  return person
}

/** How times are shown here: <Time> and showTime() from shared/time.ts want it. */
export function useClock(): { zone: string; clock: '12' | '24' } {
  const { site, person } = useStart()
  return { zone: person?.zone ?? site.zone, clock: person?.clock ?? '24' }
}

/** After logging in and out: nothing of the person before stays, and the program starts anew. */
export function startAnew(at: string) {
  // The page that is left does not change any more while the next one loads.
  queryClient.cancelQueries()
  setEditMode(false)
  location.assign(at)
}

export async function logOut() {
  try {
    await api.accounts.logOut.mutate()
    startAnew('/')
  } catch (error) {
    toast(failure(error).message, 'danger')
  }
}

/** Where somebody goes after logging in: the page they came for, or the start page. Never another site, whatever the address says. */
export function useArrivalPage(): string {
  const { home } = useSite()
  const next = new URLSearchParams(useLocation().search).get('next')
  return next && /^\/(?![/\\])/.test(next) ? next : (home ?? '/dashboard')
}

/** The title of the window. <PageHeader> does it. */
export function usePageTitle(title: string) {
  const { name } = useSite()
  useEffect(() => {
    document.title = title ? `${title} - ${name}` : name
  }, [title, name])
}
