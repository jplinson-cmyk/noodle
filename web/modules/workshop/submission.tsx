import { useQuery } from '@tanstack/react-query'
import { gradeSchema, reviewSchema } from '../../../shared/workshop.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, Checkbox, Form, Input, MarkdownField, Submit, Textarea, useForm } from '../../ui/index.ts'
import { FilledForm, Work } from './parts.tsx'

type Submission = Answer['workshop']['submission']
type Assessment = Submission['assessments'][number]

/** One piece of work with the assessments it received. Staff correct both grades here in the evaluation phase. */
export default function SubmissionPage() {
  const activityId = useNumber('activity')
  const id = useNumber('submission')
  const submission = useQuery(trpc.workshop.submission.queryOptions({ activityId, id }))
  const at = `/activities/${activityId}/workshop`
  return (
    <ActivityPage activityId={activityId} query={submission} heading={submission.data?.work.title}>
      {({ work, staff, canChange, canAssess, heldBack, max, maxAssessing, points, evaluation, strategy, criteria, assessments }) => (
        <div className="space-y-6">
          <Card className="space-y-4">
            <Work work={work} untitled />
            {(canChange || canAssess) && (
              <div className="flex flex-wrap gap-2">
                {canChange && <Button to={work.example ? `${at}/examples/${id}` : `${at}/submit`}>Edit submission</Button>}
                {canAssess && (
                  <Button variant="primary" to={`${at}/submissions/${id}/assess`}>
                    Assess
                  </Button>
                )}
              </div>
            )}
          </Card>

          {points !== null && (
            <p className="font-semibold">
              Grade for submission: {points} of {max}
            </p>
          )}
          {evaluation && <Evaluation key={id} at={{ activityId, id }} max={max} evaluation={evaluation} />}
          {heldBack && <Alert>The assessments of your work are not visible at the moment.</Alert>}

          {assessments.map((assessment, index) => (
            <Card key={assessment.id} className="space-y-4">
              <h2 className="text-lg font-bold text-ink">
                {assessment.by !== null ? `Assessment by ${assessment.by}` : assessment.own ? 'Your own assessment' : `Assessment ${index + 1}`}
              </h2>
              {assessment.done ? (
                <>
                  <p>
                    Grade: {assessment.points} of {max}
                    {assessment.quality !== null && (
                      <span className="block text-muted">
                        Grade for assessment: {assessment.quality} of {maxAssessing}
                      </span>
                    )}
                  </p>
                  <FilledForm strategy={strategy} criteria={criteria} filled={assessment} />
                </>
              ) : (
                <p className="text-muted">Not assessed yet.</p>
              )}
              {assessment.review && <Review at={{ activityId, id, assessmentId: assessment.id }} by={assessment.by} review={assessment.review} max={maxAssessing} />}
            </Card>
          ))}
          {staff && !work.example && assessments.length === 0 && <p className="text-muted">Nobody has been asked to assess this yet.</p>}
        </div>
      )}
    </ActivityPage>
  )
}

function Evaluation({ at, max, evaluation }: { at: { activityId: number; id: number }; max: number; evaluation: NonNullable<Submission['evaluation']> }) {
  const form = useForm(gradeSchema, trpc.workshop.saveGrade.mutationOptions(), { values: evaluation, input: (values) => ({ ...at, ...values }), saved: 'Saved.' })
  return (
    <Card>
      <Form form={form}>
        <h2 className="text-lg font-bold text-ink">Grade and feedback for the author</h2>
        <Input
          type="number"
          min={0}
          max={max}
          step={0.01}
          inputClass="max-w-48"
          label={`Override grade for submission (0 to ${max})`}
          description="Leave empty to use the calculated grade."
          {...form.field('points')}
        />
        <MarkdownField label="Feedback for the author" rows={4} maxLength={20_000} {...form.field('feedback')} />
        <Checkbox
          label="Publish this submission"
          description="Others in the workshop can read it, with the name of the author, when the workshop is closed."
          {...form.field('publish')}
        />
        <div>
          <Submit>Save changes</Submit>
        </div>
      </Form>
    </Card>
  )
}

function Review({
  at,
  by,
  review,
  max,
}: {
  at: { activityId: number; id: number; assessmentId: number }
  by: string | null
  review: NonNullable<Assessment['review']>
  max: number | null
}) {
  const form = useForm(reviewSchema, trpc.workshop.saveReview.mutationOptions(), { values: review, input: (values) => ({ ...at, ...values }), saved: 'Saved.' })
  return (
    <Form form={form} className="space-y-4 border-t border-line pt-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input type="number" min={0} max={16} label="Assessment weight" description="How much it counts in the grade for submission." {...form.field('weight')} />
        {max !== null && (
          <Input
            type="number"
            min={0}
            max={max}
            step={0.01}
            label={`Override grade for assessment (0 to ${max})`}
            description="Leave empty to use the calculated grade."
            {...form.field('points')}
          />
        )}
      </div>
      <Textarea label="Feedback for the assessor" rows={3} maxLength={20_000} {...form.field('feedback')} />
      <Submit variant="default">
        Save changes<span className="sr-only"> to the assessment by {by}</span>
      </Submit>
    </Form>
  )
}
