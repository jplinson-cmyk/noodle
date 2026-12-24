import { Link } from 'react-router'
import { cx } from '../ui/cx.ts'
import { useSite } from './start.ts'

export const Noodle = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={className}>
    <rect width="40" height="40" rx="10" fill="var(--color-accent)" />
    <path d="M9 28V18a5.5 5.5 0 0 1 11 0v4a5.5 5.5 0 0 0 11 0V12" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
  </svg>
)

/** compact: the small mark alone on a phone. An administrator's own pictures replace the noodle and the name. */
export function Logo({ compact, className }: { compact?: boolean; className?: string }) {
  const { name, shortName, logo, logoCompact } = useSite()
  const mark = logoCompact ?? logo
  return (
    <Link to="/" className={cx('flex min-w-0 shrink-0 items-center gap-2.5 rounded-sm', className)}>
      {compact && mark && <img src={mark} alt={name} className="h-8 w-auto max-w-24 object-contain sm:hidden" />}
      {logo ? (
        <img src={logo} alt={name} className={cx('h-9 w-auto max-w-48 object-contain', compact && 'max-sm:hidden')} />
      ) : (
        <>
          <Noodle className={cx('size-8 shrink-0', compact && mark && 'max-sm:hidden')} />
          {compact && shortName && <span className="max-w-28 truncate text-lg font-semibold text-ink sm:hidden">{shortName}</span>}
          <span className={cx('max-w-48 truncate text-lg font-semibold text-ink', compact && (shortName ? 'max-sm:hidden' : 'max-sm:sr-only'))}>{name}</span>
        </>
      )}
    </Link>
  )
}
