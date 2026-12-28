import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useCallback } from 'react'
import { linkWords } from '../../../shared/knowledge-text.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import type { ActivityScreens } from '../../app/module.ts'
import { Badge, cx, Icon, Markdown, Popup, Time } from '../../ui/index.ts'
import { modules } from '../index.ts'

type ActivityAnswer = Answer['content']['activity']
type CompletionView = NonNullable<ActivityAnswer['completion']>

/** The screens of a type, from the module that has them. */
export const screensOf = (type: string): ActivityScreens | undefined => modules.find((module) => module.activities?.[type])?.activities?.[type]

/** Text of a teacher, with the glossary words of the course linked. */
export function Prose({ courseId, text, className }: { courseId: number; text: string; className?: string }) {
  const words = useQuery(trpc.knowledge.glossary.words.queryOptions({ courseId }, { staleTime: 60_000 })).data
  const change = useCallback((html: string) => (words ? linkWords(html, words) : html), [words])
  return <Markdown text={text} change={change} className={className} />
}

/** "Restrict access" in words. Students see what is missing, staff every restriction that is set. */
export function Restricted({ reasons, locked }: { reasons: string[]; locked: boolean }) {
  if (reasons.length === 0) return null
  return (
    <div className="not-first:mt-2 rounded-md bg-sunk-strong p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Icon name="lock-closed" size={16} className="text-muted" />
        {!locked && <Badge>Restricted</Badge>}
        <span className="font-bold">Not available unless:</span>
      </p>
      <ul className="ms-6 list-disc ps-4">
        {reasons.map((reason) => (
          <li key={reason} className="wrap-anywhere">
            {reason}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** late: it asks something of this person that is not done yet. */
export function ActivityDates({ dates: { opens_at, due_at, closes_at, extended_until }, late }: { dates: ActivityAnswer['dates']; late?: boolean }) {
  const isPast = (moment: string) => new Date(moment) <= new Date()
  const overdue = late && !extended_until && due_at !== null && isPast(due_at)
  const date = (label: string, moment: string, className?: string) => (
    <span className={className}>
      <strong>{label}</strong> <Time value={moment} />
    </span>
  )
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {opens_at && date(isPast(opens_at) ? 'Opened:' : 'Opens:', opens_at)}
      {due_at && date(overdue ? 'Overdue. Due:' : 'Due:', due_at, overdue ? 'text-danger-strong' : undefined)}
      {extended_until && date('Your extended deadline:', extended_until)}
      {closes_at && !extended_until && date(isPast(closes_at) ? 'Closed:' : 'Closes:', closes_at)}
    </div>
  )
}

const control = 'inline-flex min-h-9 items-center gap-1 rounded-sm border px-3 text-sm max-sm:min-h-11 disabled:opacity-60'
const looks = {
  done: 'border-success-line bg-success-soft text-success',
  failed: 'border-danger-line bg-danger-soft text-danger-strong',
  plain: 'border-line bg-surface hover:bg-sunk-strong',
}

/** A tick, or what finishes the activity. On the course page and at the foot of the activity. */
export function Completion({ activityId, title, completion }: { activityId: number; title: string; completion: CompletionView | null }) {
  const tick = useMutation(trpc.content.tick.mutationOptions(told))
  if (!completion) return null
  const { learner, done, failed } = completion

  if (learner && completion.rule === 'manual') {
    if (!completion.canTick) return null
    return (
      <button
        type="button"
        disabled={tick.isPending}
        onClick={() => tick.mutate({ activityId, done: !done })}
        className={cx(control, done ? looks.done : 'border-line-strong bg-surface hover:bg-sunk-strong')}
      >
        {done && <Icon name="check" size={16} />}
        {done ? 'Done' : 'Mark as done'}
        <span className="sr-only">{done ? `. Mark ${title} as not done` : `: ${title}`}</span>
      </button>
    )
  }

  const [look, icon, word] = !learner
    ? (['plain', null, 'Completion'] as const)
    : done
      ? (['done', 'check', 'Done'] as const)
      : failed
        ? (['failed', 'x-mark', 'Failed'] as const)
        : (['plain', null, 'To do'] as const)
  return (
    <Popup
      label={`Completion of ${title}`}
      className="w-auto max-w-72 px-3 py-2 text-sm"
      trigger={
        <button type="button" className={cx(control, looks[look])}>
          {icon && <Icon name={icon} size={16} />}
          {word}
          <span className="sr-only">: {title}</span>
          <Icon name="chevron-down" size={16} />
        </button>
      }
    >
      <WhatFinishesIt completion={completion} />
    </Popup>
  )
}

function WhatFinishesIt({ completion: { learner, done, label, showsCondition, expectedAt } }: { completion: CompletionView }): ReactNode {
  return (
    <>
      {showsCondition ? (
        <>
          <p className="font-bold">{learner ? 'To finish this activity:' : 'To finish this activity, students must:'}</p>
          <p className="flex items-start gap-1">
            {learner && (
              <>
                <Icon name={done ? 'check' : 'x-mark'} size={16} className={cx('mt-0.5', done ? 'text-success-strong' : 'text-muted')} />
                <span className="sr-only">{done ? 'Done:' : 'Not done:'}</span>
              </>
            )}
            <span>{label}</span>
          </p>
        </>
      ) : (
        <p>{done ? 'You have finished this activity.' : 'You have not finished this activity yet.'}</p>
      )}
      {expectedAt && (
        <p className="mt-1">
          Expected by <Time value={expectedAt} />
        </p>
      )}
    </>
  )
}
