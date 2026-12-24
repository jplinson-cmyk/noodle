import { DropdownMenu } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { Link } from 'react-router'
import { confirm } from './confirm.tsx'
import { cx } from './cx.ts'
import { Icon, type IconName } from './icon.tsx'

const panel =
  'z-60 max-h-(--radix-dropdown-menu-content-available-height) max-w-[calc(100vw-1rem)] min-w-48 overflow-x-hidden overflow-y-auto rounded-menu border border-line bg-surface py-1.5 text-ink shadow-lg'
const row =
  'flex w-full cursor-pointer items-center gap-2 px-4 py-1.5 text-start text-ink outline-none select-none data-disabled:cursor-default data-disabled:opacity-50 data-highlighted:bg-accent-soft data-highlighted:text-accent-content'

/** <Menu trigger={<Button icon="ellipsis-vertical" aria-label="Actions for Week 1" />}><MenuItem onSelect={...}>Edit</MenuItem></Menu> */
export function Menu({
  trigger,
  align = 'end',
  side = 'bottom',
  className,
  children,
}: {
  trigger: ReactElement
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  className?: string
  children: ReactNode
}) {
  return (
    // Not modal: that writes a style element into the page, which the Content-Security-Policy refuses.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} side={side} sideOffset={4} collisionPadding={8} className={cx(panel, className)}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function MenuItem({
  icon,
  to,
  href,
  newTab,
  danger,
  disabled,
  current,
  confirm: question,
  onSelect,
  children,
}: {
  icon?: IconName | (string & {})
  /** A page of this program. */
  to?: string
  /** A download, or an address elsewhere. */
  href?: string
  newTab?: boolean
  danger?: boolean
  disabled?: boolean
  /** The page that is open. */
  current?: boolean
  /** Asks this question first. */
  confirm?: string
  onSelect?: () => void
  children: ReactNode
}) {
  const inside = (
    <>
      {icon && <Icon name={icon} size={20} className={danger ? '' : 'text-muted'} />}
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
    </>
  )
  const look = cx(row, danger && 'text-error data-highlighted:bg-danger-soft data-highlighted:text-danger', current && 'font-medium text-accent-content')
  const opens = newTab ? { target: '_blank', rel: 'noopener' } : {}
  const act = async () => {
    if (question && !(await confirm(question, typeof children === 'string' ? children : 'Continue'))) return
    onSelect?.()
  }
  return (
    <DropdownMenu.Item disabled={disabled} asChild onSelect={() => void act()}>
      {to ? (
        <Link to={to} className={look} aria-current={current ? 'page' : undefined} {...opens}>
          {inside}
        </Link>
      ) : href ? (
        <a href={href} className={look} {...opens}>
          {inside}
        </a>
      ) : (
        <div className={look}>{inside}</div>
      )}
    </DropdownMenu.Item>
  )
}

export const MenuSeparator = () => <DropdownMenu.Separator className="my-1.5 h-px bg-line" />

export const MenuLabel = ({ children }: { children: ReactNode }) => <DropdownMenu.Label className="px-4 py-1.5 text-sm text-muted">{children}</DropdownMenu.Label>

/** A line that opens more lines beside it. */
export function MenuMore({ label, icon, children }: { label: string; icon?: IconName; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={row}>
        {icon && <Icon name={icon} size={20} className="text-muted" />}
        <span className="flex-1">{label}</span>
        <Icon name="chevron-right" size={16} className="rtl:rotate-180" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent collisionPadding={8} className={panel}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

const Tick = () => (
  <span className="flex w-5 shrink-0">
    <DropdownMenu.ItemIndicator>
      <Icon name="check" size={20} />
    </DropdownMenu.ItemIndicator>
  </span>
)

/** One of a few, with a tick at the chosen one. */
export function MenuChoice({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: Record<string, string> }) {
  return (
    <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
      {Object.entries(options).map(([key, label]) => (
        <DropdownMenu.RadioItem key={key} value={key} className={row}>
          <Tick />
          {label}
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  )
}

/** On or off, inside a menu. */
export function MenuSwitch({ value, onChange, children }: { value: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return (
    <DropdownMenu.CheckboxItem checked={value} onCheckedChange={onChange} className={row}>
      <Tick />
      {children}
    </DropdownMenu.CheckboxItem>
  )
}
