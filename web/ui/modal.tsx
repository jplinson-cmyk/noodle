import { Dialog } from 'radix-ui'
import { type ReactElement, type ReactNode, useState } from 'react'
import { cx } from './cx.ts'
import { useFocusBack } from './focus.ts'
import { Icon } from './icon.tsx'

const sizes = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }

/**
 * A dialog over the page. With a trigger it opens by itself: <Modal title="Add a group" trigger={<Button>Add</Button>}>{(close) => ...}</Modal>.
 * Without one, open and onOpenChange say so. What is inside starts new each time it opens.
 */
export function Modal({
  title,
  hideTitle,
  description,
  trigger,
  open: given,
  onOpenChange,
  size = 'md',
  side,
  children,
}: {
  title: string
  hideTitle?: boolean
  description?: ReactNode
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  size?: keyof typeof sizes
  /** Slides in from this side and is as high as the window. */
  side?: 'start' | 'end'
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [own, setOwn] = useState(false)
  const open = given ?? own
  const focusBack = useFocusBack(open)
  const change = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  return (
    <Dialog.Root open={open} onOpenChange={change}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal>
        {/* Not Dialog.Overlay: it writes a style element into the page, which the Content-Security-Policy refuses. app.css holds the page still. */}
        <div data-holds-page className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          onCloseAutoFocus={trigger ? undefined : focusBack}
          className={cx(
            'fixed z-50 overflow-y-auto border-line bg-surface text-ink',
            side
              ? cx('inset-y-0 w-72 max-w-[calc(100vw-3rem)]', side === 'start' ? 'start-0 border-e' : 'end-0 border-s')
              : cx('inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] rounded-dialog p-6 shadow-lg dark:border', sizes[size]),
          )}
        >
          <Dialog.Title className={cx('pe-10 text-xl/6 font-bold wrap-anywhere', side && 'flex h-15 items-center border-b border-line ps-4', hideTitle && 'sr-only')}>
            {title}
          </Dialog.Title>
          {description && <Dialog.Description className="mt-2 text-muted">{description}</Dialog.Description>}
          <div className={side || hideTitle ? '' : 'mt-5'}>{typeof children === 'function' ? children(() => change(false)) : children}</div>
          <Dialog.Close aria-label="Close" className="absolute end-3 top-3 flex size-9 items-center justify-center rounded-control text-muted hover:bg-sunk-strong hover:text-ink">
            <Icon name="x-mark" size={20} />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Around the button that closes the dialog without doing anything. */
export const ModalClose = ({ children }: { children: ReactElement }) => <Dialog.Close asChild>{children}</Dialog.Close>

/** The row of buttons at the end of a dialog. */
export const ModalButtons = ({ children }: { children: ReactNode }) => <div className="mt-6 flex flex-wrap justify-end gap-2">{children}</div>
