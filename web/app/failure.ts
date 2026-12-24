import { TRPCClientError } from '@trpc/client'
import { toast } from '../ui/toast.tsx'

export type Failure = {
  /** 0: no answer at all. */
  status: number
  message: string
  /** What is wrong with a form: field name => message. Set by fieldErrors() on the server. */
  fields: Record<string, string>
  /** Seconds to wait after too many tries. */
  wait?: number
}

/** What went wrong, in words for the person. */
export function failure(error: unknown): Failure {
  const data = error instanceof TRPCClientError ? (error.data as { httpStatus?: number; fields?: Record<string, string> | null; wait?: number } | null) : null
  const status = data?.httpStatus ?? (error as { status?: number } | null)?.status ?? 0
  const fields = data?.fields ?? {}
  if (!status) return { status, fields, message: 'The site did not answer. Check your connection, then try again.' }
  // 503 comes from the maintenance mode, with the words of the administrator.
  if (status >= 500 && status !== 503) return { status, fields, message: 'Something went wrong. It is not your fault. Try again in a few minutes.' }
  return { status, fields, message: (error as Error).message, wait: data?.wait }
}

/** For a button that is no form: useMutation(trpc.content.tick.mutationOptions(told)) says why it did not work. */
export const told = { onError: (error: unknown) => toast(failure(error).message, 'danger') }
