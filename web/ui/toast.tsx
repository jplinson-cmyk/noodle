import { Toast } from 'radix-ui'
import { useSyncExternalStore } from 'react'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'

type Message = { id: number; text: string; tone: 'success' | 'info' | 'danger' }

let messages: Message[] = []
let last = 0
const listeners = new Set<() => void>()
const change = (next: Message[]) => {
  messages = next
  for (const listener of listeners) listener()
}

/** A short message at the top that goes away by itself: toast('Saved.', 'success'). What somebody has to act on goes on the page. */
export function toast(text: string, tone: Message['tone'] = 'info') {
  change([...messages.filter((message) => message.text !== text), { id: ++last, text, tone }])
}

const looks = { success: 'text-success-strong', info: 'text-accent-content', danger: 'text-error' }
const icons = { success: 'check-circle', info: 'information-circle', danger: 'exclamation-circle' }

/** Once per page, in the shell. */
export function Toaster() {
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => messages,
  )
  return (
    <Toast.Provider duration={5000} label="Message">
      {now.map(({ id, text, tone }) => (
        <Toast.Root
          key={id}
          type={tone === 'danger' ? 'foreground' : 'background'}
          onOpenChange={(open) => !open && change(messages.filter((message) => message.id !== id))}
          className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3 text-ink shadow-lg"
        >
          <Icon name={icons[tone]} size={20} className={cx('mt-0.5', looks[tone])} />
          <Toast.Description className="min-w-0 flex-1 wrap-anywhere">{text}</Toast.Description>
          <Toast.Close aria-label="Dismiss this message" className="-m-1 flex size-8 shrink-0 items-center justify-center rounded-control hover:bg-sunk-strong">
            <Icon name="x-mark" size={20} />
          </Toast.Close>
        </Toast.Root>
      ))}
      <Toast.Viewport className="fixed inset-x-0 top-[calc(var(--topbar)+0.5rem)] z-80 mx-auto flex w-[calc(100vw-1rem)] max-w-sm flex-col gap-2 outline-none print:hidden" />
    </Toast.Provider>
  )
}
