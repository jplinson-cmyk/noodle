import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { Button } from './button.tsx'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'

/** label says what the table holds. head: <th scope="col"> cells, or whole <tr> rows in rows. Wide tables scroll sideways, also with the keyboard. */
export function Table({
  label,
  head,
  rows = false,
  className,
  children,
  ...rest
}: { label: string; head?: ReactNode /** head holds its own <tr>. */; rows?: boolean } & ComponentProps<'table'>) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard has to reach what scrolls sideways
    <section className="relative overflow-x-auto rounded-md border border-line bg-surface" tabIndex={0} aria-label={label}>
      <table className={cx('data-table', className)} {...rest}>
        {head && <thead>{rows ? head : <tr>{head}</tr>}</thead>}
        <tbody>{children}</tbody>
      </table>
    </section>
  )
}

type State = Record<string, string | number>
/** A literal in the start values would allow only itself. */
type Wide<Start extends State> = { [Key in keyof Start]: Start[Key] extends number ? number : string }

/**
 * Search, filter, order and page of a list, kept in the address:
 * const [list, setList] = useList({ search: '', role: '', sort: 'name', dir: 'asc', page: 1 })
 * What has its start value is left out of the address. Any change but one of the page goes back to page 1.
 */
export function useList<const Start extends State>(start: Start): [Wide<Start>, (change: Partial<Wide<Start>>) => void] {
  const [params, setParams] = useSearchParams()
  const list = Object.fromEntries(
    Object.entries(start).map(([key, first]) => {
      const text = params.get(key)
      if (text === null) return [key, first]
      if (typeof first !== 'number') return [key, text]
      return [key, /^\d{1,9}$/.test(text) ? Number(text) : first]
    }),
  ) as Wide<Start>

  const change = (next: Partial<Wide<Start>>) =>
    setParams(
      (now) => {
        const after = new URLSearchParams(now)
        for (const [key, value] of Object.entries({ ...('page' in start && !('page' in next) ? { page: 1 } : {}), ...next })) {
          if (value === start[key] || value === '' || value === null || value === undefined) after.delete(key)
          else after.set(key, String(value))
        }
        return after
      },
      { replace: true, preventScrollReset: true },
    )
  return [list, change]
}

/** The field above a list. It waits until one stops typing. */
export function SearchField({
  label = 'Search',
  placeholder = label,
  value,
  onChange,
  className,
}: {
  label?: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  const latest = useRef(onChange)
  latest.current = onChange

  // "Clear filters", or the Back button.
  useEffect(() => {
    if (value !== sent.current) setText(value)
    sent.current = value
  }, [value])
  useEffect(() => {
    if (text === sent.current) return
    const timer = setTimeout(() => {
      sent.current = text
      latest.current(text)
    }, 300)
    return () => clearTimeout(timer)
  }, [text])

  return (
    <div className={cx('relative min-w-0', className ?? 'w-full sm:w-72')}>
      <Icon name="magnifying-glass" size={20} className="pointer-events-none absolute start-2.5 top-2.5 text-muted" />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        maxLength={100}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="control h-10 ps-10 pe-2"
      />
    </div>
  )
}

/** A <th> that orders the list by this column. list and onChange come from useList with sort and dir. */
export function SortHeader({
  column,
  list,
  onChange,
  children,
  ...rest
}: { column: string; list: { sort: string; dir: string }; onChange: (change: { sort: string; dir: string }) => void } & Omit<ComponentProps<'th'>, 'onChange'>) {
  const active = list.sort === column
  const up = list.dir !== 'desc'
  return (
    <th scope="col" aria-sort={active ? (up ? 'ascending' : 'descending') : undefined} {...rest}>
      <button
        type="button"
        onClick={() => onChange({ sort: column, dir: active && up ? 'desc' : 'asc' })}
        className="inline-flex items-center gap-1 rounded-sm font-bold hover:text-accent-content"
      >
        {children}
        <Icon name={active ? (up ? 'chevron-up' : 'chevron-down') : 'chevron-up-down'} size={16} className={active ? '' : 'text-muted'} />
      </button>
    </th>
  )
}

/** "Showing 21 to 40 of 95" and the way to the other pages. The page stands in the address under `name`, as useList has it. */
export function Pagination({ page, perPage, total, name = 'page' }: { page: number; perPage: number; total: number; name?: string }) {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const last = Math.max(1, Math.ceil(total / perPage))
  if (total === 0 || (last === 1 && page === 1)) return null
  const at = (to: number) => {
    const next = new URLSearchParams(params)
    if (to === 1) next.delete(name)
    else next.set(name, String(to))
    return `${pathname}${next.size ? `?${next}` : ''}`
  }
  // The first, the last, and two on either side of this one.
  const near = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, last])].filter((one) => one >= 1 && one <= last).sort((a, b) => a - b)

  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted">{page > last ? 'There is nothing on this page.' : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}</p>
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          <Button size="sm" variant="ghost" icon="chevron-left" className="rtl:rotate-180" aria-label="Previous page" disabled={page <= 1} to={at(Math.min(page - 1, last))} />
        </li>
        {near.map((one, i) => (
          <li key={one} className="flex items-center gap-1">
            {one - (near[i - 1] ?? 0) > 1 && <span className="px-1 text-muted">…</span>}
            <Button
              size="sm"
              variant="ghost"
              className={cx('min-w-8 px-2 tabular-nums', one === page && 'bg-accent-soft font-medium text-accent-content')}
              aria-label={`Page ${one}`}
              aria-current={one === page ? 'page' : undefined}
              to={at(one)}
            >
              {one}
            </Button>
          </li>
        ))}
        <li>
          <Button size="sm" variant="ghost" icon="chevron-right" className="rtl:rotate-180" aria-label="Next page" disabled={page >= last} to={at(page + 1)} />
        </li>
      </ul>
    </nav>
  )
}

/** Filters a list by first letter. The value is '' for all, or one capital letter. */
export function InitialsBar({ label = 'First name', value, onChange }: { label?: string; value: string; onChange: (letter: string) => void }) {
  return (
    <fieldset aria-label={label} className="flex flex-wrap items-center gap-y-1 text-sm">
      <span aria-hidden="true" className="me-2">
        {label}
      </span>
      {['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => (
        <button
          key={letter}
          type="button"
          aria-pressed={value === letter}
          onClick={() => onChange(letter)}
          className="-ms-px min-w-7 border border-line bg-surface px-1.5 py-1 text-accent-content hover:bg-sunk-strong focus-visible:z-10 aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          {letter || 'All'}
        </button>
      ))}
    </fieldset>
  )
}
