import { useSyncExternalStore } from 'react'
import { Alert, Badge, cx, Icon, Progress, TextLink, Time } from '../../../../web/ui/index.ts'
import type { Answer } from './api.ts'

type List = Pick<Answer['student'], 'who' | 'reader' | 'progress' | 'items'>
type Item = List['items'][number]

export const ProgressLine = ({ progress: { done, all } }: Pick<List, 'progress'>) => <Progress value={(100 * done) / all} label={`${done} of ${all} done`} />

const listen = (changed: () => void) => {
  addEventListener('online', changed)
  addEventListener('offline', changed)
  return () => {
    removeEventListener('online', changed)
    removeEventListener('offline', changed)
  }
}

/** The items with what is ticked. waiting: the ticks that are on their way, by item. */
export function Items({ list, level: Heading, waiting, onTick }: { list: List; level: 'h2' | 'h3'; waiting: Map<number, boolean>; onTick: (item: number, on: boolean) => void }) {
  const isOnline = useSyncExternalStore(listen, () => navigator.onLine)
  const parts: { heading: Item | null; items: Item[] }[] = []
  for (const item of list.items) {
    if (item.kind === 'heading') parts.push({ heading: item, items: [] })
    else if (parts.length > 0) parts.at(-1)?.items.push(item)
    else parts.push({ heading: null, items: [item] })
  }
  return (
    <>
      {!isOnline && list.items.some((item) => item.box !== null) && <Alert tone="warning">You are offline, so what you tick now is not saved.</Alert>}
      {parts.map(({ heading, items }) => (
        <section key={heading?.id ?? 0} className="space-y-2">
          {heading && <Heading className="text-xl/6 font-bold wrap-anywhere">{heading.text}</Heading>}
          {items.length > 0 && (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface">
              {items.map((item) => (
                <li key={item.id} className="px-4 py-2">
                  <OneItem item={item} list={list} waiting={waiting.get(item.id)} onTick={onTick} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  )
}

function OneItem({ item, list, waiting, onTick }: { item: Item; list: List; waiting?: boolean; onTick: (item: number, on: boolean) => void }) {
  const { id, text, isDone, box } = item
  const row = 'flex min-h-11 items-start gap-3 py-2.5'
  return (
    <>
      {box !== null ? (
        <label className={cx(row, 'cursor-pointer')}>
          <input
            type="checkbox"
            checked={waiting ?? box}
            onChange={(event) => onTick(id, event.target.checked)}
            aria-describedby={`about-${id}`}
            className="mt-0.5 size-5 shrink-0 cursor-pointer accent-accent"
          />
          <span className="min-w-0 wrap-anywhere">{text}</span>
        </label>
      ) : (
        <div className={row}>
          {isDone ? (
            <Icon name="check-circle" size={20} className="mt-0.5 text-success" />
          ) : (
            <span className="mt-0.5 size-5 shrink-0 rounded-full border border-line-strong" aria-hidden="true" />
          )}
          <span className="min-w-0 wrap-anywhere">{text}</span>
        </div>
      )}
      <div id={`about-${id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 ps-8 text-sm text-muted">
        <About item={item} list={list} />
      </div>
    </>
  )
}

function About({ item: { kind, due_at, isDone, box, isLate, isLinked, linked, byStudent, byTeacher }, list: { who, reader } }: { item: Item; list: List }) {
  return (
    <>
      {kind === 'may' && <Badge>Optional</Badge>}
      {isLate && <Badge tone="danger">Past its date</Badge>}
      {reader && box === null && <span>{isDone ? 'Done' : 'Not done yet'}</span>}
      {due_at && (
        <span>
          By <Time value={due_at} />
        </span>
      )}
      {isLinked ? (
        <span className="wrap-anywhere">
          {linked ? (
            <>
              Ticks itself when this is finished: <TextLink to={`/activities/${linked.id}`}>{linked.title}</TextLink>
            </>
          ) : (
            'Ticks itself when an activity is finished that you cannot open yet.'
          )}
        </span>
      ) : reader === 'student' ? (
        who === 'both' && (isDone || byStudent) && <span>{isDone ? 'Ticked by your teacher' : 'Your teacher has not ticked it yet'}</span>
      ) : (
        reader === 'staff' && (
          <>
            {byStudent ? (
              <span>
                Ticked by the student <Time value={byStudent} />
              </span>
            ) : (
              who === 'both' && <span>Not ticked by the student</span>
            )}
            {byTeacher && (
              <span>
                Ticked by {byTeacher.name ?? 'a teacher'} <Time value={byTeacher.at} />
              </span>
            )}
          </>
        )
      )}
    </>
  )
}
