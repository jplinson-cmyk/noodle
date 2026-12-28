import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Link, Navigate } from 'react-router'
import type { ActivityStart } from '../../../shared/start.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import { lazily } from '../../app/module.ts'
import { Alert, cx, EmptyState, Icon, StickyFooter } from '../../ui/index.ts'
import { ActivityDates, Completion, Prose, Restricted, screensOf } from './parts.tsx'

type Around = Answer['content']['activity']

/** The page around every activity. The type's own page goes inside it. */
export default function Activity() {
  const activityId = useNumber('activity')
  const around = useQuery(trpc.content.activity.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={around} hideTitle={around.data?.hideTitle}>
      {(data, activity) => (data.leadsTo ? <Navigate to={data.leadsTo} replace /> : <Inside key={activityId} around={data} activity={activity} />)}
    </ActivityPage>
  )
}

function Inside({ around, activity }: { around: Around; activity: ActivityStart }) {
  const { dates, completion, intro, reasons, previous, next } = around
  useViewed(activity, completion !== null && completion.rule === 'viewed' && completion.learner && !completion.done)
  const showsDates = around.showDates && Object.values(dates).some(Boolean)

  return (
    <>
      {around.isClosed && <Alert className="mb-4">This is closed. You can still read it, but not add anything new.</Alert>}

      {(showsDates || reasons.length > 0 || intro) && (
        <div className="mb-6 space-y-3 rounded-md border border-line bg-sunk p-4">
          {showsDates && <ActivityDates dates={dates} late={completion?.learner && !completion.done} />}
          <Restricted reasons={reasons} locked={false} />
          {intro && <Prose courseId={activity.course.id} text={intro} />}
        </div>
      )}

      <OfItsType activity={activity} />

      {(previous || next || completion) && (
        <StickyFooter>
          <nav aria-label="Activities" className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div className="min-w-0">{previous && <Neighbour activity={previous} way="Previous" />}</div>
            <div role="status">
              <Completion activityId={activity.id} title={activity.title} completion={completion} />
            </div>
            <div className="min-w-0">{next && <Neighbour activity={next} way="Next" />}</div>
          </nav>
        </StickyFooter>
      )}
    </>
  )
}

function OfItsType({ activity: { id, type, course, isStaff } }: { activity: ActivityStart }) {
  const screens = screensOf(type.key)
  if (type.missing || !screens) {
    return (
      <EmptyState icon={type.icon} title="This activity is not available at the moment.">
        {isStaff && `It needs the add-on "${type.key.split('_')[0]}", which is turned off or not installed. An administrator can turn it on.`}
      </EmptyState>
    )
  }
  const Page = lazily(screens.page)
  return <Page activityId={id} courseId={course.id} />
}

/** Tells the server once that somebody opened this. Nothing was there to view when the add-on is gone. */
function useViewed({ id, type }: ActivityStart, finishesIt: boolean) {
  const isTold = useRef(false)
  useEffect(() => {
    if (isTold.current || type.missing) return
    isTold.current = true
    const told = api.content.view.mutate({ activityId: id })
    // When it fails, "To do" stays on the page, and the next visit counts.
    told.then(
      () => void (finishesIt && queryClient.invalidateQueries()),
      () => {},
    )
  }, [id, type.missing, finishesIt])
}

function Neighbour({ activity: { id, title }, way }: { activity: { id: number; title: string }; way: 'Previous' | 'Next' }) {
  const isNext = way === 'Next'
  const arrow = <Icon name={isNext ? 'chevron-right' : 'chevron-left'} size={20} className="rtl:rotate-180" />
  return (
    <Link
      to={`/activities/${id}`}
      rel={isNext ? 'next' : 'prev'}
      className={cx('flex min-h-11 items-center gap-1 rounded-sm text-accent-content hover:underline', isNext && 'justify-end text-end')}
    >
      {!isNext && arrow}
      <span className="min-w-0">
        <span className="block text-sm text-muted max-sm:text-accent-content">{way}</span>
        <span className="block truncate max-sm:sr-only">{title}</span>
      </span>
      {isNext && arrow}
    </Link>
  )
}
