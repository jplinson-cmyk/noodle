import { type ReactNode, useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { usePageTitle } from '../app/start.ts'
import { cx } from './cx.ts'

export type Crumb = { label: string; to?: string | null }

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        {items.map((crumb, i) => (
          // The place in the row is what tells two crumbs with one name apart.
          <li key={`${i} ${crumb.label}`} className="flex max-w-full min-w-0 items-center gap-2">
            {i > 0 && <span aria-hidden="true">/</span>}
            {crumb.to ? (
              <Link to={crumb.to} className="truncate rounded-sm text-accent-content hover:underline">
                {crumb.label}
              </Link>
            ) : (
              <span className="truncate" aria-current={i === items.length - 1 ? 'page' : undefined}>
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

/**
 * The only h1 of the page, which is also the title of the window (or tabTitle, when that has to say more).
 * hideTitle keeps the h1 for screen readers. icon stands left of the title, actions right, children under it.
 */
export function PageHeader({
  title,
  tabTitle,
  breadcrumbs,
  hideTitle,
  icon,
  actions,
  className,
  children,
}: {
  title: string
  tabTitle?: string
  breadcrumbs?: Crumb[]
  hideTitle?: boolean
  icon?: ReactNode
  actions?: ReactNode
  className?: string
  children?: ReactNode
}) {
  usePageTitle(tabTitle ?? title)
  const heading = useFocusOnArrival()
  return (
    <header className={cx('page-header mb-4 flex flex-col gap-2', className)}>
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex max-w-full min-w-0 items-center gap-4">
          {icon && !hideTitle && <div className="shrink-0">{icon}</div>}
          <div className="min-w-0">
            <h1
              ref={heading}
              tabIndex={-1}
              className={cx('text-[1.75rem]/[2.125rem] font-bold wrap-anywhere text-ink outline-none sm:text-[2rem]/[2.375rem]', hideTitle && 'sr-only')}
            >
              {title}
            </h1>
            {children && <div className="mt-1 text-muted">{children}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  )
}

/** The title on the pages around logging in. */
export function LoginHeader({ title, tabTitle, children }: { title: string; tabTitle?: string; children?: ReactNode }) {
  usePageTitle(tabTitle ?? title)
  const heading = useFocusOnArrival()
  return (
    <div>
      <h1 ref={heading} tabIndex={-1} className="text-[1.75rem]/[2.125rem] font-bold wrap-anywhere text-ink outline-none sm:text-[2rem]/[2.375rem]">
        {title}
      </h1>
      {children && <p className="mt-2 text-muted">{children}</p>}
    </div>
  )
}

/** After a change of page the shell puts the focus on <main>. The title is better: a screen reader then says where one is. */
function useFocusOnArrival() {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (document.activeElement?.id === 'main') heading.current?.focus({ preventScroll: true })
  }, [])
  return heading
}

export const Heading = ({ level = 2, className, children }: { level?: 2 | 3 | 4; className?: string; children: ReactNode }) => {
  const Tag = `h${level}` as const
  return <Tag className={cx('font-bold wrap-anywhere text-ink', { 2: 'text-xl/6', 3: 'text-lg', 4: 'text-base' }[level], className)}>{children}</Tag>
}

/** Stays at the bottom of the window, in line with the page column, such as for Save buttons. The page leaves room for it. */
export const StickyFooter = ({ children }: { children: ReactNode }) => (
  <div className="sticky-footer">
    <div className="sticky-footer-inner">{children}</div>
  </div>
)

/** A page made for paper. Give its route frame: 'bare'. */
export function PrintPage({ title, back, children }: { title: string /** Where the button leads. */; back: string; children: ReactNode }) {
  usePageTitle(title)
  return (
    <main id="main" tabIndex={-1} className="mx-auto max-w-[830px] p-6 outline-none print:max-w-none print:p-0">
      <div className="mb-6 flex flex-wrap gap-4 print:hidden">
        <button type="button" onClick={() => window.print()} className="rounded-sm text-accent-content underline">
          Print this page
        </button>
        <Link to={back} className="rounded-sm text-accent-content underline">
          Back
        </Link>
      </div>
      {children}
    </main>
  )
}
