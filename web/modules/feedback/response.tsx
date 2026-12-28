import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Card, Markdown, StickyFooter, Time, toast } from '../../ui/index.ts'

/** What one person sent. */
export default function Response() {
  const activityId = useNumber('activity')
  const number = useNumber('number')
  const all = `/activities/${activityId}/feedback/responses`
  const navigate = useNavigate()
  const remove = useMutation(
    trpc.feedback.deleteResponse.mutationOptions({
      ...told,
      onSuccess() {
        toast('Response deleted.', 'success')
        navigate(all, { replace: true })
      },
    }),
  )
  // While it is deleted nobody asks for it again: "not found" would flash by.
  const response = useQuery(trpc.feedback.response.queryOptions({ activityId, number }, { enabled: remove.isIdle || remove.isError }))
  return (
    <ActivityPage activityId={activityId} query={response} heading={response.data?.name ?? 'Response'}>
      {({ date, answers, before, after, staysAnswered, mayDelete }) => (
        <>
          <Card>
            <dl className="space-y-6">
              <div>
                <dt className="text-sm text-muted">Date</dt>
                <dd>{date ? <Time value={date} /> : 'Not shown'}</dd>
              </div>
              {answers.map(({ id, prompt, text }) => (
                <div key={id}>
                  <dt className="font-medium">
                    <Markdown text={prompt} />
                  </dt>
                  <dd className="mt-1 wrap-anywhere whitespace-pre-line">{text ?? '-'}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <StickyFooter>
            <div className="flex w-full items-center justify-between gap-2">
              <Button icon="chevron-left" className="rtl:rotate-180" aria-label="Previous response" to={`${all}/${before}`} disabled={before === null} />
              <div className="flex flex-wrap justify-center gap-2">
                <Button to={all}>All responses</Button>
                {mayDelete && (
                  <Button
                    variant="danger"
                    busy={remove.isPending}
                    confirm={`Delete this response? You cannot get it back.${staysAnswered ? ' Whoever wrote it cannot answer again, because nobody can say who that is.' : ''}`}
                    onClick={() => remove.mutate({ activityId, number })}
                  >
                    Delete
                  </Button>
                )}
              </div>
              <Button icon="chevron-right" className="rtl:rotate-180" aria-label="Next response" to={`${all}/${after}`} disabled={after === null} />
            </div>
          </StickyFooter>
        </>
      )}
    </ActivityPage>
  )
}
