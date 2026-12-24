import { useQuery } from '@tanstack/react-query'
import { showPercent } from '../../../shared/lesson.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Card, EmptyState, Markdown, Time } from '../../ui/index.ts'
import { Facts } from './parts.tsx'

type Attempt = Answer['lesson']['attempt']
type Try = Attempt['questions'][number]['tries'][number]

/** What one person answered. */
export default function ShowAttempt() {
  const activityId = useNumber('activity')
  const attempt = useQuery(trpc.lesson.attempt.queryOptions({ activityId, attemptId: useNumber('attempt') }))
  const { data } = attempt
  return (
    <ActivityPage activityId={activityId} query={attempt} heading={data?.name ? `Attempt by ${data.name}` : 'Your answers'}>
      {({ started_at, finished_at, released, percent, questions }) => (
        <div className="space-y-6">
          <Facts
            className=""
            facts={{
              Started: <Time value={started_at} />,
              Finished: finished_at ? <Time value={finished_at} /> : 'Not finished',
              Score: released ? showPercent(percent) : 'Not released yet',
            }}
          />
          {questions.length === 0 && <EmptyState icon="map" title="No questions were answered" />}
          <ol className="space-y-4">
            {questions.map(({ id, title, body, tries }) => (
              <li key={id}>
                <Card className="space-y-4">
                  <h3 className="text-xl/6 font-bold wrap-anywhere">{title}</h3>
                  <Markdown text={body} />
                  {tries.map((one, i) => (
                    <div key={one.id} className="border-t border-line pt-3">
                      <p className="text-sm text-muted">{[`Answer ${i + 1}`, ...judged(one)].join(', ')}</p>
                      {one.texts.map((text) => (
                        <p key={text} className="wrap-anywhere whitespace-pre-line">
                          {text}
                        </p>
                      ))}
                      {one.comment && (
                        <div className="mt-3 rounded-md bg-sunk p-3">
                          <p className="text-sm font-medium">Comment from your teacher</p>
                          <Markdown text={one.comment} />
                        </div>
                      )}
                    </div>
                  ))}
                </Card>
              </li>
            ))}
          </ol>
        </div>
      )}
    </ActivityPage>
  )
}

function judged({ waiting, is_correct, points, max_points }: Try): string[] {
  if (waiting) return ['waiting for a teacher']
  if (points === null) return []
  return [...(is_correct === null ? [] : [is_correct ? 'right' : 'not right']), `${points} of ${max_points} points`]
}
