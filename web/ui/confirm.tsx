import { AlertDialog } from 'radix-ui'
import { useSyncExternalStore } from 'react'
import { Button } from './button.tsx'
import { lastingFocus } from './focus.ts'

type Question = { text: string; act: string; from: HTMLElement | null; answer: (yes: boolean) => void }

let open: Question | null = null
const listeners = new Set<() => void>()
const show = (question: Question | null) => {
  open = question
  for (const listener of listeners) listener()
}

/** if (await confirm('Delete this course?', 'Delete')) ... The buttons and menu items of the kit ask by themselves with their `confirm`. */
export const confirm = (text: string, act = 'Continue'): Promise<boolean> => {
  const from = lastingFocus()
  // A menu that is still closing would take the focus back.
  return new Promise((answer) => setTimeout(() => show({ text, act, from, answer })))
}

/** Once per page, in the shell. */
export function ConfirmDialog() {
  const question = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
  )
  const close = (yes: boolean) => {
    question?.answer(yes)
    show(null)
  }
  if (!question) return null
  return (
    <AlertDialog.Root open onOpenChange={(stays) => !stays && close(false)}>
      <AlertDialog.Portal>
        <div data-holds-page className="fixed inset-0 z-70 bg-black/50" />
        <AlertDialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            question.from?.focus()
          }}
          className="fixed inset-0 z-70 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] max-w-md overflow-y-auto rounded-dialog border border-line bg-surface p-6 text-ink shadow-lg"
        >
          <AlertDialog.Title className="wrap-anywhere whitespace-pre-line">{question.text}</AlertDialog.Title>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            {/* The dialog starts with the focus here. */}
            <AlertDialog.Cancel asChild>
              <Button>Cancel</Button>
            </AlertDialog.Cancel>
            <Button variant={/\b(delete|remove|erase)\b/i.test(question.text) ? 'danger' : 'primary'} onClick={() => close(true)}>
              {question.act}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
