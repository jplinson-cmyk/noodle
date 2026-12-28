import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { accountStates } from '../../../shared/directory.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Problem } from '../../app/problem.tsx'
import { Badge, Button, type Crumb, Modal, ModalButtons, ModalClose, Submit, TextLink, toast } from '../../ui/index.ts'
import { adminCrumbs } from '../site/crumbs.ts'

/** Site administration / Users / Cohorts / Year 10 */
export const crumbs = (tab: 'Users' | 'Courses', ...rest: Crumb[]): Crumb[] => [...adminCrumbs(tab, '').slice(0, 2), ...rest]

const tones = { active: 'success', invited: 'warning', suspended: 'danger' } as const
export const AccountState = ({ state }: { state: keyof typeof accountStates }) => <Badge tone={tones[state]}>{accountStates[state]}</Badge>

/** For a page that asks the server nothing before it shows. */
export const NotAllowed = () => <Problem failure={{ status: 403, message: 'You are not allowed to do this.', fields: {} }} />

export const KeptInBackups = () => (
  <p className="text-muted">
    Course backups and site backups made before this still hold the personal details. They are not deleted for you. <TextLink to="/admin/backups">Delete course backups</TextLink>
  </p>
)

/** The end of a form in a dialog. */
export const FormButtons = ({ children }: { children?: string }) => (
  <ModalButtons>
    <ModalClose>
      <Button>Cancel</Button>
    </ModalClose>
    <Submit>{children}</Submit>
  </ModalButtons>
)

/** Asks before accounts are deleted. children say what is lost. */
export function EraseModal({
  title,
  open,
  close,
  keep = 'Keep account',
  act = 'Delete for good',
  busy,
  onErase,
  children,
}: {
  title: string
  open: boolean
  close: () => void
  keep?: string
  act?: string
  busy: boolean
  onErase: () => void
  children: ReactNode
}) {
  return (
    <Modal title={title} size="sm" open={open} onOpenChange={close}>
      <div className="space-y-4">
        {children}
        <KeptInBackups />
      </div>
      <ModalButtons>
        <ModalClose>
          <Button variant="ghost">{keep}</Button>
        </ModalClose>
        <Button variant="danger" busy={busy} onClick={onErase}>
          {act}
        </Button>
      </ModalButtons>
    </Modal>
  )
}

/** What can be done with one account, in the list and on its own page. */
export function useAccountActions() {
  const { users } = trpc.directory
  const said = (text: string) => ({ ...told, onSuccess: () => toast(text, 'success') })
  return {
    suspend: useMutation(users.suspend.mutationOptions(said('Account suspended.'))),
    reinstate: useMutation(users.reinstate.mutationOptions(said('Account active again.'))),
    passwordLink: useMutation(users.passwordLink.mutationOptions(told)),
    erase: useMutation(users.erase.mutationOptions(told)),
  }
}

export function saveCsv(name: string, text: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  link.download = name
  link.click()
  // Not at once: the browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
