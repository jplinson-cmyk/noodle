import { ago } from '../../../shared/people.ts'
import { showTime } from '../../../shared/time.ts'
import { useClock } from '../../app/start.ts'

/** "3 days ago", or "3d ago" where there is little room, with the exact time for who points at it. */
export function Ago({ value, short }: { value: string | null; short?: boolean }) {
  const { zone, clock } = useClock()
  if (!value) return null
  return (
    <time dateTime={value} title={showTime(value, zone, clock)}>
      {short ? ago(value).replace(/ (mo|\w)\w* ago$/, '$1 ago') : ago(value)}
    </time>
  )
}

/** The number of things that wait, on yellow. */
export const Count = ({ children }: { children: React.ReactNode }) => (
  <span className="min-w-5 rounded-full bg-yolk px-1.5 text-center text-xs leading-5 font-semibold text-yolk-ink tabular-nums">{children}</span>
)
