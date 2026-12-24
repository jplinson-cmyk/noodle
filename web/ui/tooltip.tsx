import { Popover, Tooltip as RadixTooltip } from 'radix-ui'
import { type ReactElement, type ReactNode, useState } from 'react'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'

/** A word for something without words, on hover and focus. It is not read out: the button itself still needs an aria-label. */
export function Tooltip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={400}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content sideOffset={6} collisionPadding={8} className="z-60 max-w-72 rounded-menu bg-ink px-2 py-1 text-xs text-paper">
            {text}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  )
}

/** A question mark that opens a short explanation, also with a finger and the keyboard. Fields have it as `help`. */
export function Help({ label = 'Help', children }: { label?: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger className="-my-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full align-middle text-accent-content" aria-label={label}>
        <Icon name="question-mark-circle" size={20} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className="z-60 max-w-72 rounded-menu border border-line bg-surface px-3 py-2 text-sm text-ink shadow-lg"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** A panel that hangs on its button and leaves the page usable, such as the list of notifications. children(close). */
export function Popup({
  trigger,
  label,
  className,
  onOpenChange,
  children,
}: {
  trigger: ReactElement
  label: string
  className?: string
  onOpenChange?: (open: boolean) => void
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const change = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          aria-label={label}
          className={cx('z-60 w-[min(24rem,calc(100vw-1rem))] rounded-lg border border-line bg-surface text-ink shadow-lg', className)}
        >
          {typeof children === 'function' ? children(() => change(false)) : children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
