import type { ComponentProps, MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router'
import { confirm } from './confirm.tsx'
import { cx } from './cx.ts'
import { Icon, type IconName } from './icon.tsx'

type Look = {
  /** ghost: no frame until the mouse is over it. */
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  size?: 'base' | 'sm' | 'xs'
  icon?: IconName | (string & {})
  /** After the words, such as chevron-down. */
  iconEnd?: IconName | (string & {})
  /** Working: disabled, with a turning wheel. */
  busy?: boolean
}

export type ButtonProps = Look & {
  /** A page of this program. */
  to?: string
  /** Something else: a download, an address elsewhere. */
  href?: string
  target?: string
  download?: boolean
  /** Asks this question first, in the site's own dialog. */
  confirm?: string
} & Omit<ComponentProps<'button'>, 'size'>

const variants = {
  default: 'border border-press bg-neutral-soft text-neutral-ink hover:bg-press dark:border-line-strong',
  primary: 'bg-accent text-accent-foreground hover:bg-accent-hover active:bg-accent-active',
  danger: 'bg-danger-strong text-white hover:bg-danger-strong-hover',
  ghost: 'text-ink hover:bg-sunk-strong aria-pressed:bg-sunk-strong',
}
const sizes = { base: 'min-h-10 px-4 py-1.5', sm: 'min-h-8 px-3 py-1 text-sm', xs: 'min-h-6 px-2 py-0.5 text-xs' }
const squares = { base: 'size-10', sm: 'size-8', xs: 'size-6' }

/** Give a button without words an aria-label. */
export function Button({
  variant = 'default',
  size = 'base',
  icon,
  iconEnd,
  busy,
  to,
  href,
  target,
  download,
  confirm: question,
  className,
  children,
  onClick,
  type = 'button',
  disabled,
  ...rest
}: ButtonProps) {
  const bare = children === undefined || children === null
  const small = size === 'base' ? 20 : 16
  const look = cx(
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-control text-center',
    variants[variant],
    bare ? squares[size] : sizes[size],
    disabled || busy ? 'pointer-events-none opacity-60' : '',
    className,
  )
  const inside: ReactNode = (
    <>
      {busy ? <Spinner size={small} /> : icon && <Icon name={icon} size={small} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={16} />}
    </>
  )

  if ((to || href) && !disabled) {
    const more = rest as unknown as ComponentProps<'a'>
    const opens = target === '_blank' ? { target, rel: 'noopener' } : { target }
    return to ? (
      <Link to={to} className={look} {...opens} {...more} onClick={onClick as never}>
        {inside}
      </Link>
    ) : (
      <a href={href} className={look} download={download} {...opens} {...more} onClick={onClick as never}>
        {inside}
      </a>
    )
  }

  const press = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!question) return onClick?.(event)
    const button = event.currentTarget
    event.preventDefault()
    if (!(await confirm(question, wordsOf(button)))) return
    if (type === 'submit') button.form?.requestSubmit()
    else onClick?.(event)
  }
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={look} {...rest} onClick={press}>
      {inside}
    </button>
  )
}

/** The dialog repeats what was pressed. An icon has a spoken name only, "Delete Essay 1": the first word will do. */
// biome-ignore lint/performance/useDomNodeTextContent: words that are not on the screen do not count
const wordsOf = (button: HTMLElement): string => button.innerText.trim() || (button.ariaLabel ?? '').split(' ')[0] || 'Continue'

export function Spinner({ size = 20 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      aria-hidden="true"
      className="shrink-0 animate-spin"
    >
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  )
}

/** Words that lead somewhere, in a text or a list. `to` for a page of this program, `href` for everything else. */
export function TextLink({ to, href, newTab, className, children, ...rest }: { to?: string; href?: string; newTab?: boolean } & ComponentProps<'a'>) {
  const look = cx('rounded-sm text-accent-content hover:underline', className)
  const opens = newTab ? { target: '_blank', rel: 'noopener' } : {}
  const inside = (
    <>
      {children}
      {newTab && <span className="sr-only"> (opens in a new tab)</span>}
    </>
  )
  return to ? (
    <Link to={to} className={look} {...opens} {...rest}>
      {inside}
    </Link>
  ) : (
    <a href={href} className={look} {...opens} {...rest}>
      {inside}
    </a>
  )
}

/** Looks like a link, does something on this page. */
export function LinkButton({ className, type = 'button', ...rest }: ComponentProps<'button'>) {
  return <button type={type} className={cx('rounded-sm text-start text-accent-content hover:underline disabled:opacity-60', className)} {...rest} />
}
