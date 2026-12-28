import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { calendarViews } from '../../../shared/home.ts'
import { showTime } from '../../../shared/time.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { useClock } from '../../app/start.ts'
import { Badge, Button, cx, EmptyState, Icon, Load, PageHeader, Select, useList } from '../../ui/index.ts'
import { countOf, type Entry, EntryCard, kinds, Pill } from './calendar-parts.tsx'
import { dayAndMonth, isSameMonth, longDay, monthAndYear, monthName, numberOf, shortWeekday, weekday, wholeDate } from './dates.ts'
import { type AskedEvent, EventWindow } from './event-form.tsx'

type Data = Answer['home']['calendar']
type Kind = Data['hidden'][number]
/** The address of another part of the calendar, with the course that is chosen now. */
type At = (query: Record<string, string>) => string
type Shown = { data: Data; at: At; ask: (asked: AskedEvent) => void }
type Days = [day: string, entries: Entry[]][]

/** The days that have something, in order. */
const daysOf = (data: Data): Days => Object.entries(data.days).sort(([a], [b]) => (a < b ? -1 : 1))

const views = { month: Month, week: Week, day: OneDay, upcoming: Upcoming }

/** A month, a week, one day, or what comes next. */
export default function Calendar() {
  const { zone } = useClock()
  const [{ view, month, day, course }, go] = useList({ view: 'month', month: '', day: '', course: '' })
  const courseId = /^[1-9]\d{0,14}$/.test(course) ? Number(course) : null
  /** Null until somebody switches a kind on or off here: then what the site remembers counts. */
  const [hidden, setHidden] = useState<Kind[] | null>(null)
  const [asked, setAsked] = useState<AskedEvent | null>(null)
  const calendar = useQuery(trpc.home.calendar.queryOptions({ view, month, day, courseId, hidden }, { placeholderData: keepPreviousData }))
  const remember = useMutation(trpc.home.hideTypes.mutationOptions())
  const at: At = (query) => {
    const words = new URLSearchParams({ ...query, ...(courseId ? { course } : {}) }).toString()
    return `/calendar${words && `?${words}`}`
  }

  return (
    <Load query={calendar} whole>
      {(data) => {
        const View = views[data.view]
        return (
          <>
            <PageHeader
              title="Calendar"
              actions={
                <Button variant="primary" onClick={() => setAsked({ act: 'new', day: data.view === 'day' ? data.current : null })}>
                  New event
                </Button>
              }
            />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
              <nav aria-label="Calendar view" className="min-w-0">
                <ul className="-m-1 flex flex-wrap gap-1 p-1">
                  {Object.entries(calendarViews).map(([key, label]) => (
                    <li key={key}>
                      <Link to={at(key === 'month' ? {} : { view: key })} className="pill" aria-current={data.view === key ? 'page' : undefined}>
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              <Select
                label="Course"
                hideLabel
                className="w-full sm:w-64"
                empty="All courses"
                options={data.courses.map(({ id, title }) => ({ value: String(id), label: title }))}
                value={course}
                onChange={(chosen: string | null) => go({ course: chosen ?? '' })}
              />
            </div>

            <div className={cx(calendar.isPlaceholderData && 'opacity-60')}>
              <View data={data} at={at} ask={setAsked} />
            </div>

            <Key
              hidden={data.hidden}
              change={(next) => {
                setHidden(next)
                remember.mutate({ hidden: next })
              }}
            />
            <footer className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
              <Button size="sm" to="/calendar/export">
                Import or export calendars
              </Button>
              <span className="text-muted">Times are in {showTime(new Date(), zone).split(' ').at(-1)}.</span>
            </footer>
            <EventWindow asked={asked} close={() => setAsked(null)} />
          </>
        )
      }}
    </Load>
  )
}

type Way = { to: string; label: string; word?: string }

function Turn({ title, before, after }: { title: string; before: Way; after: Way }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <Button variant="ghost" to={before.to} aria-label={before.label} className="px-2">
        <Icon name="chevron-left" size={20} className="rtl:rotate-180" />
        {before.word && <span className="max-sm:sr-only">{before.word}</span>}
      </Button>
      <h2 className="text-center text-xl font-bold">{title}</h2>
      <Button variant="ghost" to={after.to} aria-label={after.label} className="px-2">
        {after.word && <span className="max-sm:sr-only">{after.word}</span>}
        <Icon name="chevron-right" size={20} className="rtl:rotate-180" />
      </Button>
    </div>
  )
}

function DayNumber({ day, count, today, muted, to }: { day: string; count: number; today: string; muted?: boolean; to: string }) {
  return (
    <Link
      to={to}
      aria-label={`${weekday(day)} ${dayAndMonth(day)}, ${countOf(count)}`}
      aria-current={day === today ? 'date' : undefined}
      className={cx(
        'mx-auto flex size-8 items-center justify-center rounded-full text-sm tabular-nums hover:underline md:ms-auto md:me-0',
        day === today ? 'bg-accent font-bold text-accent-foreground' : muted ? 'text-muted' : 'text-ink',
      )}
    >
      {numberOf(day)}
    </Link>
  )
}

function Month({ data, at, ask }: Shown) {
  const { current, before, after, today, weeks, days } = data
  const monthAt = (day: string) => at({ month: day.slice(0, 7) })
  return (
    <>
      <Turn
        title={monthAndYear(current)}
        before={{ to: monthAt(before), label: `Previous month: ${monthAndYear(before)}`, word: monthName(before) }}
        after={{ to: monthAt(after), label: `Next month: ${monthAndYear(after)}`, word: monthName(after) }}
      />
      <div className="overflow-hidden rounded-md border border-line bg-surface">
        <table className="w-full table-fixed border-collapse">
          <caption className="sr-only">Events in {monthAndYear(current)}</caption>
          <thead>
            <tr>
              {weeks[0]?.map((day) => (
                <th key={day} scope="col" abbr={weekday(day)} className="border-b border-line px-1 py-2 text-center text-sm font-bold">
                  {shortWeekday(day)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]} className="not-first:border-t not-first:border-line">
                {week.map((day) => (
                  <InMonth key={day} day={day} list={days[day] ?? []} today={today} inMonth={isSameMonth(day, current)} to={at({ view: 'day', day })} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-6 md:hidden">
        <DayLists days={daysOf(data).filter(([day]) => isSameMonth(day, current))} today={today} ask={ask} empty="Nothing on this month." />
      </div>
    </>
  )
}

/** Dots on a phone, and names where there is room. */
function InMonth({ day, list, today, inMonth, to }: { day: string; list: Entry[]; today: string; inMonth: boolean; to: string }) {
  // Three fit. Late work never hides behind "more".
  const first = list.toSorted((a, b) => Number(b.overdue) - Number(a.overdue)).slice(0, 3)
  const shown = list.filter((entry) => first.includes(entry))
  return (
    <td className={cx('h-14 border-line p-1 align-top not-first:border-s md:h-28', !inMonth && 'bg-paper')}>
      <DayNumber day={day} count={list.length} today={today} muted={!inMonth} to={to} />
      {shown.length > 0 && (
        <>
          <div aria-hidden="true" className="mt-0.5 flex justify-center gap-0.5 md:hidden">
            {shown.map(({ key, type }) => (
              <span key={key} className={cx('size-1.5 rounded-full', kinds[type].dot)} />
            ))}
          </div>
          <div className="mt-1 flex flex-col gap-1 max-md:hidden">
            {shown.map((entry) => (
              <Pill key={entry.key} entry={entry} day={to} />
            ))}
            {list.length > 3 && (
              <Link to={to} className="px-1 text-xs text-accent-content hover:underline">
                {list.length - 3} more
              </Link>
            )}
          </div>
        </>
      )}
    </td>
  )
}

/** Days below each other, for a phone. */
function DayLists({ days, today, ask, empty }: { days: Days; today: string; ask: Shown['ask']; empty: string }) {
  if (!days.length) return <p className="text-muted">{empty}</p>
  return days.map(([day, list]) => (
    <section key={day} className="not-first:mt-6">
      <h3 className="mb-2 text-base font-bold">
        {weekday(day)} {dayAndMonth(day)} {day === today && <Badge tone="info">Today</Badge>}
      </h3>
      <Cards list={list} ask={ask} />
    </section>
  ))
}

const Cards = ({ list, ask }: { list: Entry[]; ask: Shown['ask'] }) => (
  <ul className="flex flex-col gap-3">
    {list.map((entry) => (
      <li key={entry.key}>
        <EntryCard entry={entry} ask={ask} />
      </li>
    ))}
  </ul>
)

/** Seven columns, or on a phone the days below each other. */
function Week({ data, at, ask }: Shown) {
  const { current, before, after, today, weeks, days } = data
  const week = weeks[0] ?? []
  const last = week.at(-1) ?? current
  const from = isSameMonth(current, last) ? numberOf(current) : current.slice(0, 4) === last.slice(0, 4) ? dayAndMonth(current) : wholeDate(current)
  return (
    <>
      <Turn
        title={`${from} to ${wholeDate(last)}`}
        before={{ to: at({ view: 'week', day: before }), label: 'Previous week' }}
        after={{ to: at({ view: 'week', day: after }), label: 'Next week' }}
      />
      <ol className="grid grid-cols-7 rounded-md border border-line bg-surface max-md:hidden">
        {week.map((day) => {
          const list = days[day] ?? []
          const to = at({ view: 'day', day })
          return (
            <li key={day} className="min-h-64 min-w-0 border-line p-2 not-first:border-s">
              <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
                <span className="text-sm font-bold">{shortWeekday(day)}</span>
                <DayNumber day={day} count={list.length} today={today} to={to} />
              </div>
              <div className="flex flex-col gap-1.5">
                {list.map((entry) => (
                  <Pill key={entry.key} entry={entry} day={to} />
                ))}
              </div>
            </li>
          )
        })}
      </ol>
      <div className="md:hidden">
        <DayLists days={daysOf(data)} today={today} ask={ask} empty="Nothing on this week." />
      </div>
    </>
  )
}

function OneDay({ data: { current, before, after, days }, at, ask }: Shown) {
  const list = days[current] ?? []
  return (
    <>
      <Turn title={longDay(current)} before={{ to: at({ view: 'day', day: before }), label: 'Previous day' }} after={{ to: at({ view: 'day', day: after }), label: 'Next day' }} />
      {list.length === 0 ? <EmptyState icon="calendar-days" title="There are no events on this day" /> : <Cards list={list} ask={ask} />}
    </>
  )
}

function Upcoming({ data, ask }: Shown) {
  const days = daysOf(data)
  if (!days.length) {
    return (
      <EmptyState icon="calendar-days" title="There are no upcoming events">
        {data.lookahead === 1 ? 'Nothing in the next day.' : `Nothing in the next ${data.lookahead} days.`}
      </EmptyState>
    )
  }
  return days.map(([day, list]) => (
    <section key={day} className="not-first:mt-6">
      <h2 className="mb-2 text-lg font-bold">{longDay(day)}</h2>
      <Cards list={list} ask={ask} />
    </section>
  ))
}

/** What the colours mean, and at the same time the switch for each kind. */
function Key({ hidden, change }: { hidden: Kind[]; change: (hidden: Kind[]) => void }) {
  return (
    <section className="mt-6" aria-labelledby="calendar-key">
      <h2 id="calendar-key" className="mb-2 text-sm font-bold">
        Show or hide
      </h2>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(kinds) as Kind[]).map((kind) => {
          const on = !hidden.includes(kind)
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              onClick={() => change(on ? [...hidden, kind] : hidden.filter((one) => one !== kind))}
              className={cx(
                'inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong px-3 text-sm',
                on ? kinds[kind].tone : 'bg-surface text-muted line-through',
              )}
            >
              <Icon name={on ? kinds[kind].icon : 'eye-slash'} size={16} />
              {kinds[kind].label}
            </button>
          )
        })}
      </div>
    </section>
  )
}
