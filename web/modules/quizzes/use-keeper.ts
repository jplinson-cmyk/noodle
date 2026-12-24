import { useEffect, useSyncExternalStore } from 'react'
import type { Response } from '../../../shared/questions.ts'
import { type Answer, api, queryClient } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Keeper } from './keeper.ts'

export type AttemptView = Answer['quizzes']['attempt']

/** Everything that was asked about this attempt, whatever the page. */
const about = (id: number) => ({ queryKey: [['quizzes', 'attempt'], { input: { id } }] })

/** They live as long as the program, so an answer goes on its way also after somebody left the page. */
const keepers = new Map<number, Keeper>()

function keeperOf(attemptId: number): Keeper {
  let keeper = keepers.get(attemptId)
  if (!keeper) {
    const save = async (answerId: number, response: Response | null, stamp: string) => {
      try {
        // A dead connection can take minutes to say so.
        const saved = await api.quizzes.save.mutate({ id: attemptId, answerId, response, stamp }, { signal: AbortSignal.timeout(20_000) })
        remember(attemptId, answerId, response, saved.stamp)
        return saved.stamp
      } catch (error) {
        const { status } = failure(error)
        // The log in page comes, and after it this page again with everything that was typed.
        if (status === 401) queryClient.invalidateQueries({ queryKey: [['core', 'start']] })
        // The page is behind: another window was faster, or the attempt is over.
        if ([403, 404, 409].includes(status)) queryClient.invalidateQueries(about(attemptId))
        throw error
      }
    }
    keeper = new Keeper(attemptId, save, shelf())
    keepers.set(attemptId, keeper)
  }
  return keeper
}

/** Null in a browser that keeps nothing. */
function shelf(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

/** Puts a saved answer into what the pages of the attempt already have, so that they need not ask again after every letter. */
function remember(attemptId: number, answerId: number, response: Response | null, stamp: string): void {
  const asking = queryClient.isFetching(about(attemptId)) > 0
  // What left the site before this answer was saved would put the old one back.
  void queryClient.cancelQueries(about(attemptId))
  for (const query of queryClient.getQueryCache().findAll(about(attemptId))) {
    // With the time it had, because the countdown counts from there.
    queryClient.setQueryData<AttemptView>(query.queryKey, (view) => view && withAnswer(view, answerId, response, stamp), { updatedAt: query.state.dataUpdatedAt })
  }
  void queryClient.invalidateQueries({ ...about(attemptId), refetchType: asking ? 'active' : 'none' })
  void queryClient.resetQueries({ queryKey: [['quizzes', 'summary'], { input: { id: attemptId } }] })
}

function withAnswer(view: AttemptView, id: number, response: Response | null, stamp: string): AttemptView {
  if (view.where !== 'open') return view
  const files = view.questions.find((question) => question.id === id)?.response?.files
  const state = stamp === '' && !files?.length ? ('unanswered' as const) : ('answered' as const)
  return {
    ...view,
    panel: view.panel.map((item) => (item.id === id ? { ...item, state } : item)),
    questions: view.questions.map((question) => (question.id === id ? { ...question, state, stamp, checked: null, response: { ...response, files } } : question)),
  }
}

/** What was answered in this window and may not have arrived yet. */
export function useKeeper(attemptId: number): Keeper {
  const keeper = keeperOf(attemptId)
  useSyncExternalStore(keeper.subscribe, keeper.version)
  useEffect(() => {
    void keeper.again()
    const send = () => void keeper.flush()
    // A phone may never come back to a page that went out of sight.
    const hide = () => document.visibilityState === 'hidden' && send()
    const leave = (event: BeforeUnloadEvent) => {
      if (keeper.unsaved.length === 0) return
      send()
      event.preventDefault()
    }
    addEventListener('online', send)
    addEventListener('beforeunload', leave)
    document.addEventListener('visibilitychange', hide)
    return () => {
      removeEventListener('online', send)
      removeEventListener('beforeunload', leave)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [keeper])
  return keeper
}
