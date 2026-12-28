import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Loading } from '../ui/load.tsx'
import { failure } from './failure.ts'
import { addPlugins } from './plugins.ts'
import { Router } from './router.tsx'
import { startQuery } from './start.ts'
import { wear } from './theme.ts'

/** Asks who is here and how the site looks, and then draws the program. */
export function Begin() {
  const start = useQuery(startQuery)
  const plugins = useQuery({ queryKey: ['plugins'], queryFn: addPlugins, staleTime: Number.POSITIVE_INFINITY })
  const site = start.data?.site
  useEffect(() => {
    if (!site) return
    wear(site)
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (icon) icon.href = site.favicon ?? '/favicon.svg'
  }, [site])

  if (start.data && plugins.data) return <Router />
  // Without the site there is no frame to stand in, so these two are bare.
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      {start.isPending || plugins.isPending ? (
        <Loading />
      ) : (
        <>
          <h1 className="text-xl font-bold">The site does not answer</h1>
          <p className="mt-2 text-muted">{failure(start.error ?? plugins.error).message}</p>
          <button
            type="button"
            onClick={() => Promise.all([start.refetch(), plugins.refetch()])}
            className="mt-4 rounded-control bg-accent px-4 py-2 text-accent-foreground hover:bg-accent-hover"
          >
            Try again
          </button>
        </>
      )}
    </main>
  )
}
