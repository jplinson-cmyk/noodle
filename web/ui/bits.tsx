import { type ComponentProps, type ReactNode, useId, useState } from 'react'
import { initials } from '../../shared/accounts.ts'
import { showClock, showDay, showTime } from '../../shared/time.ts'
import { useClock } from '../app/start.ts'
import { cx } from './cx.ts'
import { Icon, type IconName } from './icon.tsx'

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const alerts: Record<Tone, [string, IconName]> = {
  info: ['border-info-line bg-info-soft text-info', 'information-circle'],
  success: ['border-success-line bg-success-soft text-success', 'check-circle'],
  warning: ['border-warning-line bg-warning-soft text-warning', 'exclamation-triangle'],
  danger: ['border-danger-line bg-danger-soft text-danger', 'exclamation-circle'],
  neutral: ['border-line bg-sunk-strong text-ink', 'information-circle'],
}

/** A message in the page. Pass role="alert" for a problem that needs attention at once. */
export function Alert({ tone = 'info', dismissible, className, children, ...rest }: { tone?: Tone; dismissible?: boolean } & ComponentProps<'div'>) {
  const [shown, setShown] = useState(true)
  if (!shown) return null
  const [colours, icon] = alerts[tone]
  return (
    <div role="status" className={cx('flex items-start gap-3 rounded-md border px-4 py-3', colours, className)} {...rest}>
      <Icon name={icon} size={20} className="mt-0.5" />
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
      {dismissible && (
        <button type="button" onClick={() => setShown(false)} className="-my-1 -me-2 flex size-8 shrink-0 items-center justify-center rounded-sm" aria-label="Dismiss this message">
          <Icon name="x-mark" size={20} />
        </button>
      )}
    </div>
  )
}

const badges: Record<Tone, string> = {
  neutral: 'bg-neutral-soft text-neutral-ink',
  info: 'bg-info-soft text-info',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
}

/** One or two words about the state of something. */
export const Badge = ({ tone = 'neutral', icon, className, children }: { tone?: Tone; icon?: IconName; className?: string; children: ReactNode }) => (
  <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs leading-none font-semibold whitespace-nowrap', badges[tone], className)}>
    {icon && <Icon name={icon} size={16} className="size-3.5" />}
    {children}
  </span>
)

/** A white panel. */
export const Card = ({ className, ...rest }: ComponentProps<'div'>) => (
  <div className={cx('card min-w-0 rounded-md border border-line bg-surface p-4 sm:p-6', className)} {...rest} />
)

/** A card with a title, for the block drawer and the Dashboard. actions stand at the right of the title. */
export function Block({ title, actions, className, children }: { title: string; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cx('card min-w-0 rounded-md border border-line bg-surface', className)}>
      <header className="flex min-h-12 items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 className="min-w-0 text-xl/6 font-bold wrap-anywhere">{title}</h2>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

/** Nothing here yet: says so, and what to do about it. */
export function EmptyState({
  icon,
  title,
  actions,
  className,
  children,
}: {
  icon?: IconName | (string & {})
  title: string
  actions?: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-12 text-center', className)}>
      {icon && (
        <span className="mb-4 flex size-20 items-center justify-center rounded-full bg-sunk-strong text-muted">
          <Icon name={icon} className="size-9" />
        </span>
      )}
      <p className="text-xl/6 font-bold text-ink">{title}</p>
      {children && <div className="mt-2 max-w-md text-muted">{children}</div>}
      {actions && <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  )
}

/** value: 0 to 100. */
export function Progress({ value, label, className }: { value: number; label: string; className?: string }) {
  const percent = Math.round(Math.max(0, Math.min(100, value || 0)))
  return (
    <div className={className}>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted">{label}</span>
        <span className="text-ink tabular-nums">{percent}% complete</span>
      </div>
      <div className="strand" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="strand-done" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}

/** The picture of a person, or their initials. Decoration: print the name beside it. size: pixels. */
export function Avatar({ name, picture, size = 35, className }: { name: string; picture?: string | null; size?: number; className?: string }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) }
  return picture ? (
    <img src={picture} alt="" style={style} className={cx('shrink-0 rounded-full object-cover', className)} />
  ) : (
    <span
      aria-hidden="true"
      style={style}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-neutral-soft font-semibold text-neutral-ink select-none', className)}
    >
      {initials(name)}
    </span>
  )
}

const kinds: Record<string, string> = {
  assessment: 'text-kind-assessment',
  collaboration: 'text-kind-collaboration',
  communication: 'text-kind-communication',
  interactive: 'text-kind-interactive',
  resource: 'text-kind-resource',
}

/** icon and category come with the activity from the server. Decoration: print the type or the name beside it. size: pixels. */
export const ActivityIcon = ({ icon, category, size = 48, className }: { icon: string; category: string; size?: number; className?: string }) => (
  <span
    aria-hidden="true"
    style={{ width: size, height: size, borderRadius: Math.min(16, Math.round(size / 3)) }}
    className={cx('inline-flex shrink-0 items-center justify-center bg-current/10', kinds[category] ?? 'text-kind-other', className)}
  >
    <Icon name={icon} style={{ width: '50%', height: '50%' }} />
  </span>
)

/** A moment (ISO, UTC) in the person's own time zone: "4 Feb 2026, 17:05 GMT+8". only leaves the clock or the day out. A dash for none. */
export function Time({ value, only, className }: { value: string | Date | null | undefined; only?: 'day' | 'clock'; className?: string }) {
  const { zone, clock } = useClock()
  if (!value) return <span className={className}>&ndash;</span>
  const text = only === 'day' ? showDay(value, zone) : only === 'clock' ? showClock(value, zone, clock) : showTime(value, zone, clock)
  return (
    <time dateTime={new Date(value).toISOString()} className={className}>
      {text}
    </time>
  )
}

/** Files to open or download, as files.view on the server gives them. */
export function FileList({ files, className }: { files: { id: number; name: string; url: string; size: string; icon?: string }[]; className?: string }) {
  if (!files.length) return null
  return (
    <ul className={cx('min-w-0 divide-y divide-line rounded-lg border border-line bg-surface', className)}>
      {files.map((file) => (
        <li key={file.id}>
          <a href={file.url} target="_blank" rel="noopener" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-sunk-strong">
            <Icon name={file.icon ?? 'paper-clip'} size={20} className="text-muted" />
            <span className="min-w-0 flex-1 truncate text-accent-content">{file.name}</span>
            <span className="shrink-0 text-muted">{file.size}</span>
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/** A switch between a few views of the same page. For pages with their own address use <Tabs>. */
export function Segments<Value extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: Value
  onChange: (value: Value) => void
  options: Record<Value, string>
}) {
  const id = useId()
  return (
    <fieldset aria-labelledby={id} className="flex flex-wrap gap-1">
      <span id={id} className="sr-only">
        {label}
      </span>
      {(Object.entries(options) as [Value, string][]).map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={cx('pill', value === key && 'is-current')}>
          {text}
        </button>
      ))}
    </fieldset>
  )
}
