import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { assessmentSchema } from '../../../shared/workshop.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, Form, Input, Markdown, MarkdownField, RadioGroup, Submit, Textarea, useForm } from '../../ui/index.ts'
import { type Criterion, FilledForm, pointsText, Work } from './parts.tsx'

type Assessing = Answer['workshop']['assessment']

/** One person's own assessment of one submission: to fill in while that is allowed, afterwards to read. */
export default function AssessPage() {
  const activityId = useNumber('activity')
  const id = useNumber('submission')
  const query = useQuery(trpc.workshop.assessment.queryOptions({ activityId, id }))
  return (
    <ActivityPage activityId={activityId} query={query} heading={query.data?.work.example ? 'Assess an example' : 'Assess a submission'}>
      {({ work, asReference, ready, canAssess, refusal, instructions, own, reference, quality, strategy, criteria, ...rest }) => (
        <div className="space-y-6">
          <Card>
            <Work work={work} />
          </Card>

          {refusal && <Alert tone="warning">{refusal}</Alert>}
          {canAssess && !ready && <Alert tone="warning">The assessment form is not ready yet.</Alert>}
          {canAssess && ready && (
            <Card className="space-y-6">
              <h2 className="text-xl font-bold text-ink">{asReference ? 'Reference assessment' : 'Assessment form'}</h2>
              {instructions && <Markdown text={instructions} />}
              {/* The next piece of work starts with an empty form. */}
              <Fill key={id} at={{ activityId, id }} example={work.example} strategy={strategy} criteria={criteria} own={own} {...rest} />
            </Card>
          )}

          {own?.done && (!canAssess || reference) && (
            <Card className="space-y-4">
              <h2 className="text-xl font-bold text-ink">Your assessment</h2>
              <p>Grade you gave: {own.percent}%</p>
              <FilledForm strategy={strategy} criteria={criteria} filled={own} />
              {quality && quality.points !== null && (
                <p className="font-semibold">
                  Grade for this assessment: {quality.points} of {quality.max}
                </p>
              )}
              {quality?.feedback && (
                <>
                  <h3 className="font-semibold text-ink">Feedback for you as the assessor</h3>
                  <Markdown text={quality.feedback} />
                </>
              )}
            </Card>
          )}

          {reference && (
            <Card className="space-y-4">
              <h2 className="text-xl font-bold text-ink">Reference assessment</h2>
              <p>Grade given: {reference.percent}%</p>
              <FilledForm strategy={strategy} criteria={criteria} filled={reference} />
            </Card>
          )}
        </div>
      )}
    </ActivityPage>
  )
}

type Filling = Pick<Assessing, 'strategy' | 'criteria' | 'own' | 'feedback_mode' | 'next'>

function Fill({ at, example, strategy, criteria, own, feedback_mode, next }: { at: { activityId: number; id: number }; example: boolean } & Filling) {
  const home = `/activities/${at.activityId}`
  const navigate = useNavigate()
  const form = useForm(assessmentSchema({ strategy, criteria, feedback_mode }), trpc.workshop.assess.mutationOptions(), {
    values: {
      answers: Object.fromEntries(criteria.map(({ id }) => [id, own?.answers[id] ?? { points: null, level: null, comment: null }])) as never,
      feedback: own?.feedback ?? '',
    },
    input: ({ answers, feedback }) => ({ ...at, answers, feedback }),
    saved: 'Assessment saved.',
  })
  const save = async (then: 'close' | 'stay' | 'next') => {
    const sent = await form.submit()
    if (!sent) return sent
    if (then === 'next' && sent.result.next !== null) navigate(`${home}/workshop/submissions/${sent.result.next}/assess`)
    // An example shows the comparison now.
    else if (then !== 'stay' && !example) navigate(home)
    return sent
  }

  return (
    <Form form={{ ...form, submit: () => save('close') }}>
      {criteria.map((criterion, index) => (
        <fieldset key={criterion.id} className="min-w-0 space-y-4 rounded-md border border-line px-4 pt-1 pb-4" aria-describedby={`criterion-${criterion.id}`}>
          <legend className="px-1 font-bold text-ink">Criterion {index + 1}</legend>
          <div id={`criterion-${criterion.id}`}>
            <Markdown text={criterion.description} />
          </div>
          {strategy === 'accumulative' && (
            <Input
              type="number"
              min={0}
              max={criterion.max_points}
              step={0.01}
              inputClass="max-w-40"
              label={`Grade (0 to ${criterion.max_points})`}
              {...form.field(`answers.${criterion.id}.points`)}
            />
          )}
          {strategy === 'errors' && (
            <RadioGroup
              label="Your answer"
              options={[
                { value: 1, label: criterion.yes_label },
                { value: 0, label: criterion.no_label },
              ]}
              {...form.field(`answers.${criterion.id}.points`)}
            />
          )}
          {strategy === 'rubric' && <RadioGroup label="Level" options={levels(criterion)} {...form.field(`answers.${criterion.id}.level`)} />}
          {strategy !== 'rubric' && <Textarea label="Comment" rows={3} maxLength={10_000} {...form.field(`answers.${criterion.id}.comment`)} />}
        </fieldset>
      ))}

      {feedback_mode !== 'off' && (
        <MarkdownField label={feedback_mode === 'required' ? 'Overall feedback (required)' : 'Overall feedback'} rows={5} maxLength={20_000} {...form.field('feedback')} />
      )}

      <div className="flex flex-wrap gap-2">
        <Submit>{example ? 'Save' : 'Save and close'}</Submit>
        {!example && (
          <Button disabled={form.busy} onClick={() => save('stay')}>
            Save and continue editing
          </Button>
        )}
        {!example && next !== null && (
          <Button disabled={form.busy} onClick={() => save('next')}>
            Save and show next
          </Button>
        )}
        <Button to={home}>{example ? 'Back to the workshop' : 'Cancel'}</Button>
      </div>
    </Form>
  )
}

const levels = (criterion: Criterion) => criterion.levels.map(({ id, definition, points }) => ({ value: id, label: definition, description: pointsText(points) }))
