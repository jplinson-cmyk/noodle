import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { failure } from '../app/failure.ts'
import { Problem } from '../app/problem.tsx'
import { Alert } from './bits.tsx'
import { Button, Spinner } from './button.tsx'

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <p role="status" className="flex items-center gap-3 py-8 text-muted">
    <Spinner />
    {label}
  </p>
)

/**
 * <Load query={course}>{(data) => ...}</Load>: a page or a part of one that waits for its data.
 * whole: this is the page itself, so what cannot be opened becomes the page that says so. empty stands there when a list has nothing.
 */
export function Load<Data>({
  query,
  whole,
  empty,
  loading,
  children,
}: {
  query: UseQueryResult<Data, any>
  whole?: boolean
  empty?: ReactNode
  loading?: ReactNode
  children: (data: Data) => ReactNode
}) {
  if (query.data !== undefined) {
    return Array.isArray(query.data) && !query.data.length && empty !== undefined ? empty : children(query.data)
  }
  if (query.isPending) return loading ?? <Loading />
  const wrong = failure(query.error)
  if (whole && wrong.status >= 400) return <Problem failure={wrong} />
  return (
    <Alert tone="danger" role="alert">
      <p>{wrong.message}</p>
      <Button size="sm" className="mt-2" busy={query.isFetching} onClick={() => query.refetch()}>
        Try again
      </Button>
    </Alert>
  )
}
