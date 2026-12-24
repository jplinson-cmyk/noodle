import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { createTRPCClient, httpBatchLink } from '@trpc/client'
import type { inferRouterOutputs } from '@trpc/server'
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query'
import type { AppRouter } from '../../server/modules/index.ts'
import { failure } from './failure.ts'

/** 401: the visit has ended. The first question of the program is asked again, and the router then shows the log in page. */
const ended = (error: unknown) => {
  if (failure(error).status === 401) queryClient.invalidateQueries({ queryKey: [['core', 'start']] })
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: ended }),
  mutationCache: new MutationCache({
    onError: ended,
    // After any change everything on the screen is asked for again, so no page has to know what its change touches.
    onSuccess: () => void queryClient.invalidateQueries(),
  }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Asking again helps when the network failed, not when the server said no.
      retry: (tries, error) => tries < 2 && [0, 502, 504].includes(failure(error).status),
    },
  },
})

// An open page asks for news by itself, and that must not keep somebody logged in. A key, a click or a playing video does.
let active = true
for (const type of ['input', 'keydown', 'pointerdown', 'wheel']) addEventListener(type, () => (active = true), { capture: true, passive: true })
const busy = () => document.activeElement?.tagName === 'IFRAME' || [...document.querySelectorAll('video, audio')].some((media) => !(media as HTMLMediaElement).paused)

export function activeHeader(): Record<string, string> {
  const yes = active || busy()
  active = false
  return yes ? { 'x-noodle-active': '1' } : {}
}

/** What a procedure answers, as it arrives here: Answer['courses']['show']. */
export type Answer = inferRouterOutputs<AppRouter>

/** For calls outside a component. In one: useQuery(trpc.courses.show.queryOptions({ id })) and useMutation(trpc.courses.change.mutationOptions()). */
export const api = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: '/api', headers: activeHeader, maxURLLength: 4000, maxItems: 50 })] })
export const trpc = createTRPCOptionsProxy<AppRouter>({ client: api, queryClient })
