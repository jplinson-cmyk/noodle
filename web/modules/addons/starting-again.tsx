import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { trpc } from '../../app/api.ts'
import { Alert, Card, PageHeader, Spinner } from '../../ui/index.ts'

const key = 'noodle.addons'
type News = { id: string | null; message: string }

/** What to say once the page is loaded anew. */
export function takeNews(): News | null {
  const news = sessionStorage.getItem(key)
  sessionStorage.removeItem(key)
  return news && JSON.parse(news)
}

/** The program starts again after a plugin was changed. Asks every second whether it is back, and then loads the page anew, with other screens. */
export function StartingAgain({ id, message, boot }: News & { boot: string }) {
  const now = useQuery(trpc.addons.boot.queryOptions(undefined, { refetchInterval: 1000, refetchIntervalInBackground: true, retry: false, staleTime: 0, gcTime: 0 }))
  const isBack = now.data !== undefined && now.data !== boot
  const [isLate, setLate] = useState(false)

  useEffect(() => {
    if (!isBack) return
    sessionStorage.setItem(key, JSON.stringify({ id, message } satisfies News))
    location.assign('/admin/addons')
  }, [isBack, id, message])
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 60_000)
    return () => clearTimeout(timer)
  }, [])

  return (
    <>
      <PageHeader title="Noodle starts again" />
      <Card className="max-w-3xl space-y-4">
        <p role="status" className="flex items-start gap-3">
          <Spinner />
          <span>The change is saved. Noodle starts again to use it, which takes a few seconds. Keep this page open: it goes on by itself.</span>
        </p>
        {isLate && (
          <Alert tone="warning" role="alert">
            This takes longer than usual. Look at the computer where Noodle runs, and start it there when it has stopped.
          </Alert>
        )}
      </Card>
    </>
  )
}
