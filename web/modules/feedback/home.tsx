import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../app/api.ts'
import { Alert, Button, EmptyState, Load } from '../../ui/index.ts'
import { closedText, Facts, promise } from './parts.tsx'

/** What stands on the page of the activity. */
export default function FeedbackHome({ activityId }: { activityId: number }) {
  const home = useQuery(trpc.feedback.home.queryOptions({ activityId }))
  const at = `/activities/${activityId}/feedback`
  return (
    <Load query={home}>
      {({ staff, mayEdit, questions, anonymous, answered, mayAnswer, maySeeResults }) => (
        <section className="space-y-4" aria-label="Survey">
          {staff && (
            <>
              <Facts facts={{ 'Submitted answers': staff.responses, Questions: questions }} />
              {staff.closed && <p className="text-sm text-muted">{closedText}</p>}
              <div className="flex flex-wrap gap-2">
                {mayEdit && (
                  <Button variant="primary" to={`${at}/questions`}>
                    Edit questions
                  </Button>
                )}
                {questions > 0 && <Button to={`${at}/answer`}>Preview questions</Button>}
              </div>
            </>
          )}

          <p>{promise(anonymous)}</p>
          {answered && <Alert tone="success">You have answered these questions.</Alert>}
          {(mayAnswer || maySeeResults) && (
            <div className="flex flex-wrap gap-2">
              {mayAnswer && (
                <Button variant="primary" to={`${at}/answer`}>
                  {answered ? 'Answer again' : 'Answer the questions'}
                </Button>
              )}
              {maySeeResults && <Button to={`${at}/analysis`}>See the results</Button>}
            </div>
          )}
          {questions === 0 && <EmptyState icon="megaphone" title="There are no questions yet" />}
        </section>
      )}
    </Load>
  )
}
