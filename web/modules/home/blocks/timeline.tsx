import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type TimelineChoices, timelineFilters, timelineSorts } from '../../../../shared/home.ts'
import { forInput } from '../../../../shared/time.ts'
import { type Answer, trpc } from '../../../app/api.ts'
import { told } from '../../../app/failure.ts'
import { useClock } from '../../../app/start.ts'
import { ActivityIcon, Badge, Block, Button, cx, Icon, Load, Menu, MenuChoice, SearchField, TextLink, Time } from '../../../ui/index.ts'
import { dayAndMonth, longDay } from '../dates.ts'

type Row = Answer['home']['timeline']['rows'][number]

const perPage = 20
const perCourse = 5

/** What to do next: work that is due, and for teachers work that waits for a mark. */
export default function Timeline() {
  const [search, setSearch] = useState('')
  const [count, setCount] = useState(perPage)
  /** Courses that show all their rows. */
  const [opened, setOpened] = useState<number[]>([])
  const choose = useMutation(trpc.home.chooseTimeline.mutationOptions(told))
  const startAgain = () => {
    setCount(perPage)
    setOpened([])
  }
  const change = (chosen: Partial<TimelineChoices>) => {
    startAgain()
    choose.mutate(chosen)
  }

  return (
    <Block title="Timeline">
      <Load query={useQuery(trpc.home.timeline.queryOptions())}>
        {({ chosen, courses, rows }) => {
          if (!courses.length) {
            return (
              <p className="text-muted">
                You are not in a course yet. <TextLink to="/courses">Browse courses</TextLink>
              </p>
            )
          }
          const wanted = search.trim().toLowerCase()
          const found = rows.filter((row) => `${row.title} ${row.course} ${row.type}`.toLowerCase().includes(wanted))
          return (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Menu
                  align="start"
                  trigger={
                    <Button iconEnd="chevron-down" aria-label={`Filter the timeline: ${timelineFilters[chosen.filter]}`}>
                      {timelineFilters[chosen.filter]}
                    </Button>
                  }
                >
                  <MenuChoice value={chosen.filter} onChange={(filter) => change({ filter: filter as TimelineChoices['filter'] })} options={timelineFilters} />
                </Menu>
                <Menu
                  align="start"
                  trigger={
                    <Button iconEnd="chevron-down" aria-label={`Sort the timeline: ${timelineSorts[chosen.sort]}`}>
                      {timelineSorts[chosen.sort]}
                    </Button>
                  }
                >
                  <MenuChoice value={chosen.sort} onChange={(sort) => change({ sort: sort as TimelineChoices['sort'] })} options={timelineSorts} />
                </Menu>
                <SearchField
                  label="Search by activity type or name"
                  value={search}
                  onChange={(text) => {
                    startAgain()
                    setSearch(text)
                  }}
                  className="w-full sm:ms-auto sm:w-64 xl:w-96"
                />
              </div>
              {chosen.sort === 'dates' ? (
                <ByDate rows={found} count={count} more={() => setCount(count + perPage)} />
              ) : (
                courses.map(({ id, title }) => {
                  const own = found.filter((row) => row.courseId === id)
                  const shown = opened.includes(id) ? own : own.slice(0, perCourse)
                  return (
                    <section key={id} aria-label={title} className="not-first:mt-6">
                      <h3 className="text-base font-bold wrap-anywhere">
                        <TextLink to={`/courses/${id}`}>{title}</TextLink>
                      </h3>
                      {own.length === 0 ? <p className="mt-1 text-sm text-muted">No upcoming activities due</p> : <Rows rows={shown} />}
                      {shown.length < own.length && (
                        <Button size="sm" className="mt-2" onClick={() => setOpened([...opened, id])}>
                          Show more activities<span className="sr-only">: {title}</span>
                        </Button>
                      )}
                    </section>
                  )
                })
              )}
            </>
          )
        }}
      </Load>
    </Block>
  )
}

function ByDate({ rows, count, more }: { rows: Row[]; count: number; more: () => void }) {
  const { zone } = useClock()
  if (!rows.length) {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center text-muted">
        <Icon name="clipboard-document-check" className="size-12" />
        <p>No upcoming activities due</p>
      </div>
    )
  }
  const days = Map.groupBy(rows.slice(0, count), ({ at }) => at && forInput(at, zone).slice(0, 10))
  return (
    <>
      {[...days].map(([day, own]) => (
        <section key={day ?? ''} className="not-first:mt-5">
          <h3 className="text-base font-bold">{day ? longDay(day) : 'No due date'}</h3>
          <Rows rows={own} underDay />
        </section>
      ))}
      {rows.length > count && (
        <Button className="mt-4" onClick={more}>
          Show more activities
        </Button>
      )}
    </>
  )
}

/** Under a day each row names its course. Under a course it names its day. */
function Rows({ rows, underDay = false }: { rows: Row[]; underDay?: boolean }) {
  const { zone } = useClock()
  return (
    <ul className="divide-y divide-line">
      {rows.map(({ activityId, title, course, icon, category, at, overdue, note, url, action }) => (
        <li key={activityId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
          {at && (
            <span className={cx('w-16 shrink-0 text-sm tabular-nums', overdue ? 'text-danger' : 'text-muted')}>
              <Time value={at} only="clock" />
              {!underDay && <span className="block text-xs">{dayAndMonth(forInput(at, zone).slice(0, 10))}</span>}
            </span>
          )}
          <ActivityIcon icon={icon} category={category} size={32} />
          <div className="min-w-0 flex-1 basis-40">
            <h4 className="text-base font-normal wrap-anywhere">
              <TextLink to={`/activities/${activityId}`}>{title}</TextLink> {overdue && <Badge tone="danger">Overdue</Badge>}
            </h4>
            <p className="text-sm wrap-anywhere text-muted">
              {note}
              {underDay && ` · ${course}`}
            </p>
          </div>
          {action && (
            <Button size="sm" to={url}>
              {action}
              <span className="sr-only">: {title}</span>
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}
