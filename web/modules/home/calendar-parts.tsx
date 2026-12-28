import { Link } from 'react-router'
import { forInput } from '../../../shared/time.ts'
import type { Answer } from '../../app/api.ts'
import { useClock } from '../../app/start.ts'
import { Badge, Button, cx, Icon, Markdown, TextLink, Time } from '../../ui/index.ts'
import { wholeDate } from './dates.ts'
import type { AskedEvent } from './event-form.tsx'

export type Entry = Answer['home']['upcoming'][number]

export const kinds = {
  site: { label: 'Site events', one: 'Site event', icon: 'globe-alt', soft: 'bg-danger-soft', tone: 'bg-danger-soft text-danger', dot: 'bg-danger' },
  course: { label: 'Course events', one: 'Course event', icon: 'academic-cap', soft: 'bg-warning-soft', tone: 'bg-warning-soft text-warning', dot: 'bg-warning' },
  group: { label: 'Group events', one: 'Group event', icon: 'user-group', soft: 'bg-success-soft', tone: 'bg-success-soft text-success', dot: 'bg-success' },
  user: { label: 'User events', one: 'User event', icon: 'user', soft: 'bg-info-soft', tone: 'bg-info-soft text-info', dot: 'bg-info' },
} as const

export const countOf = (events: number): string => (events === 0 ? 'no events' : events === 1 ? 'one event' : `${events} events`)

const line = 'flex flex-wrap items-center gap-x-2'

/** One event as a card. Its state is always written in words. */
export function EntryCard({ entry, ask }: { entry: Entry; ask: (asked: AskedEvent) => void }) {
  const { zone } = useClock()
  const { title, type, icon, label, course, at, ends, url, done, overdue, event } = entry
  const dayOf = (moment: string) => forInput(moment, zone).slice(0, 10)
  return (
    <article className="card rounded-md border border-line bg-surface">
      <header className={cx('flex items-start gap-3 rounded-t-md px-4 py-3', kinds[type].soft)}>
        <Icon name={icon} size={20} className="mt-0.5" />
        <h3 className="min-w-0 flex-1 text-base font-bold wrap-anywhere">
          {url ? (
            <Link to={url} className="hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
        {event?.canChange && (
          <div className="-my-1 flex shrink-0">
            <Button size="sm" variant="ghost" icon="pencil-square" aria-label={`Edit ${title}`} onClick={() => ask({ act: 'edit', id: event.id })} />
            <Button size="sm" variant="ghost" icon="trash" aria-label={`Delete ${title}`} onClick={() => ask({ act: 'delete', id: event.id, title, repeats: event.repeats })} />
          </div>
        )}
      </header>
      <dl className="flex flex-col gap-1 px-4 py-3 text-sm">
        <div>
          <dt className="sr-only">When</dt>
          <dd className={line}>
            <Icon name="clock" size={16} className="text-muted" />
            {label && <span>{label}</span>}
            <span className="tabular-nums">
              {wholeDate(dayOf(at))}, <Time value={at} only="clock" />
            </span>
            {ends && (
              <span className="tabular-nums">
                to {dayOf(ends) !== dayOf(at) && `${wholeDate(dayOf(ends))}, `}
                <Time value={ends} only="clock" />
              </span>
            )}
            {overdue ? <Badge tone="danger">Overdue</Badge> : done && <Badge tone="success">Done</Badge>}
          </dd>
        </div>
        <div>
          <dt className="sr-only">Kind</dt>
          <dd className={cx(line, 'text-muted')}>
            <Icon name="calendar" size={16} />
            {kinds[type].one}
            {course && <TextLink to={`/courses/${course.id}`}>{course.title}</TextLink>}
          </dd>
        </div>
        {event?.location && (
          <div>
            <dt className="sr-only">Place</dt>
            <dd className="flex items-center gap-2 wrap-anywhere">
              <Icon name="map-pin" size={16} className="text-muted" />
              {event.location}
            </dd>
          </div>
        )}
        {event?.description && (
          <div>
            <dt className="sr-only">Description</dt>
            <dd>
              <Markdown text={event.description} />
            </dd>
          </div>
        )}
      </dl>
      {url && (
        <footer className="border-t border-line px-4 py-2 text-sm">
          <TextLink to={url}>
            Go to activity<span className="sr-only">: {title}</span>
          </TextLink>
        </footer>
      )}
    </article>
  )
}

/** One event inside a day. Kind and state are written, for who cannot tell the colours apart. */
export function Pill({ entry, day }: { entry: Entry; day: string }) {
  const { key, title, type, icon, label, course, url, done, overdue } = entry
  return (
    <Link
      to={url ?? day}
      title={[title, course?.title].filter(Boolean).join(', ')}
      className={cx(
        'flex items-start gap-1 rounded-sm px-1.5 py-1 text-xs hover:underline',
        overdue ? 'bg-danger-soft text-danger' : done ? 'bg-neutral-soft text-neutral-ink' : kinds[type].tone,
      )}
    >
      <Icon name={icon} size={16} className="mt-px size-3" />
      <span className="min-w-0">
        <span className="sr-only">{kinds[type].one}: </span>
        {overdue ? <strong>Overdue </strong> : done && <strong>Done </strong>}
        <span className="line-clamp-2 wrap-anywhere">
          {title}
          {label && <span className={cx(key.startsWith('due-') && 'sr-only')}> ({label.toLowerCase()})</span>}
        </span>
      </span>
    </Link>
  )
}
