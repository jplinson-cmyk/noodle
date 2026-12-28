import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Badge, cx } from '../../ui/index.ts'

export type Notice = Answer['messages']['notices']['latest'][number]

export const titleOf = (notice: Notice): string => notice.title || 'Something changed in one of your courses.'

/** Marks a notice as read and goes to the page it is about. */
export function useOpenNotice(): (id: string) => void {
  const navigate = useNavigate()
  const { mutate } = useMutation(trpc.messages.notices.open.mutationOptions({ ...told, onSuccess: (path) => path && navigate(path) }))
  return (id) => mutate({ id })
}

/** The inside of the button that opens it. when: the time, exact or not. */
export const NoticeText = ({ notice, body, when }: { notice: Notice; body: string | null; when: ReactNode }) => (
  <>
    <span className="min-w-0 flex-1">
      <span className={cx('block wrap-anywhere text-ink', !notice.read && 'font-semibold')}>{titleOf(notice)}</span>
      {body && <span className="mt-0.5 block text-sm wrap-anywhere text-muted">{body}</span>}
      <span className="mt-1 block text-sm text-muted">{when}</span>
    </span>
    {!notice.read && <Badge tone="info">New</Badge>}
  </>
)
