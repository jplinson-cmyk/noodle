import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { essayMark } from '../../../shared/lesson.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Card, EmptyState, Form, Input, MarkdownField, Pagination, Submit, Switch, Time, useForm, useList } from '../../ui/index.ts'

type Essay = Answer['lesson']['essays']['essays'][number]

/** Where a teacher reads and marks what students wrote. */
export default function Essays() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ onlyWaiting: 1, page: 1 })
  const onlyWaiting = list.onlyWaiting === 1
  /** The one whose form is open. */
  const [marking, setMarking] = useState<number | null>(null)
  const page = Math.max(1, list.page)
  const essays = useQuery(trpc.lesson.essays.queryOptions({ activityId, all: !onlyWaiting, page, marking }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={essays} heading="Mark essays">
      {({ essays, total, perPage }) => (
        <>
          <div className="mb-4">
            <Switch label="Only essays without a mark" value={onlyWaiting} onChange={(yes: boolean) => setList({ onlyWaiting: yes ? 1 : 0 })} />
          </div>
          {total === 0 && <EmptyState icon="check-circle" title={onlyWaiting ? 'No essays are waiting' : 'No essays yet'} />}
          <ul className="space-y-4">
            {essays.map((essay) => (
              <li key={essay.id}>
                <Card className="space-y-4">
                  <div>
                    <h3 className="text-xl/6 font-bold wrap-anywhere">{essay.name}</h3>
                    <p className="mt-1 text-sm text-muted">
                      {essay.title}, <Time value={essay.created_at} />
                    </p>
                  </div>
                  <p className="wrap-anywhere whitespace-pre-line">{essay.text}</p>
                  {marking === essay.id ? (
                    <MarkForm activityId={activityId} essay={essay} close={() => setMarking(null)} />
                  ) : (
                    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                      {essay.points !== null && (
                        <span>
                          {essay.points} of {essay.max_points} points
                        </span>
                      )}
                      {essay.own ? (
                        <span className="text-muted">You cannot mark your own work.</span>
                      ) : (
                        <Button aria-label={`Mark the essay by ${essay.name}`} onClick={() => setMarking(essay.id)}>
                          {essay.points === null ? 'Mark' : 'Change mark'}
                        </Button>
                      )}
                    </div>
                  )}
                </Card>
              </li>
            ))}
          </ul>
          <Pagination page={page} perPage={perPage} total={total} />
        </>
      )}
    </ActivityPage>
  )
}

function MarkForm({ activityId, essay: { id, points, max_points, feedback }, close }: { activityId: number; essay: Essay; close: () => void }) {
  const form = useForm(essayMark, trpc.lesson.markEssay.mutationOptions(), {
    // Without a mark the field is empty, and an empty one is told at the field.
    values: { points: points as number, feedback },
    input: (mark) => ({ activityId, answerId: id, ...mark }),
    saved: 'Mark saved.',
    done: close,
  })
  return (
    <Form form={form} className="space-y-4 border-t border-line pt-4">
      <Input type="number" min={0} max={max_points ?? 0} step="any" autoFocus inputClass="max-w-40" label={`Points out of ${max_points}`} {...form.field('points')} />
      <MarkdownField rows={4} maxLength={20_000} label="Comment" {...form.field('feedback')} />
      <div className="flex flex-wrap gap-2">
        <Submit>Save mark</Submit>
        <Button onClick={close}>Cancel</Button>
      </div>
    </Form>
  )
}
