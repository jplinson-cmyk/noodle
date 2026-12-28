import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { trpc } from '../../../app/api.ts'
import { Block, Button, cx, Load, TextLink } from '../../../ui/index.ts'
import { countOf } from '../calendar-parts.tsx'
import { dayAndMonth, isSameMonth, monthAndYear, numberOf, shortWeekday, weekday } from '../dates.ts'
import { type AskedEvent, EventWindow } from '../event-form.tsx'

/** A small month. Each day leads to the full calendar. */
export default function Calendar() {
  const [month, setMonth] = useState('')
  const [asked, setAsked] = useState<AskedEvent | null>(null)
  const calendar = useQuery(trpc.home.calendar.queryOptions({ view: 'month', month, day: '', courseId: null, hidden: null }, { placeholderData: keepPreviousData }))
  return (
    <Block title="Calendar">
      <Load query={calendar}>
        {({ current, before, after, today, weeks, days }) => (
          <>
            <div className="mb-2 flex items-center justify-between">
              <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Previous month" onClick={() => setMonth(before.slice(0, 7))} />
              <p aria-live="polite" className="font-bold">
                <Link to={`/calendar?month=${current.slice(0, 7)}`} className="hover:underline">
                  {monthAndYear(current)}
                </Link>
              </p>
              <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next month" onClick={() => setMonth(after.slice(0, 7))} />
            </div>
            <table className="w-full table-fixed text-center text-sm">
              <caption className="sr-only">{monthAndYear(current)}</caption>
              <thead>
                <tr>
                  {weeks[0]?.map((day) => (
                    <th key={day} scope="col" abbr={weekday(day)} className="py-1 font-bold">
                      {shortWeekday(day)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={week[0]}>
                    {week.map((day) => {
                      const list = days[day] ?? []
                      const titles = list.slice(0, 5).map((entry) => entry.title)
                      return (
                        <td key={day} className="p-0.5">
                          {isSameMonth(day, current) && (
                            <Link
                              to={`/calendar?view=day&day=${day}`}
                              aria-label={`${weekday(day)} ${dayAndMonth(day)}, ${countOf(list.length)}`}
                              aria-current={day === today ? 'date' : undefined}
                              title={titles.join(', ') || undefined}
                              className={cx(
                                'mx-auto flex size-8 flex-col items-center justify-center rounded-full tabular-nums hover:bg-accent-soft',
                                day === today && 'bg-accent font-bold text-accent-foreground hover:text-accent-content',
                              )}
                            >
                              <span className="leading-none">{numberOf(day)}</span>
                              {list.length > 0 && <span aria-hidden="true" className="mt-0.5 h-1 w-3.5 rounded-full bg-current" />}
                            </Link>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Load>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <TextLink to="/calendar">Full calendar</TextLink>
        <Button size="sm" onClick={() => setAsked({ act: 'new', day: null })}>
          New event
        </Button>
      </div>
      <EventWindow asked={asked} close={() => setAsked(null)} />
    </Block>
  )
}
