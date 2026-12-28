import { useMutation, useQuery } from '@tanstack/react-query'
import { pick } from '../../../shared/resources.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Button, CheckboxGroup, Form, Heading, Load, RadioGroup, Submit, Table, TextLink, useForm } from '../../ui/index.ts'
import { peopleAnswered } from './parts.tsx'

type ChoiceAnswer = Answer['resources']['choice']

export default function Choice({ activityId }: { activityId: number }) {
  const choice = useQuery(trpc.resources.choice.queryOptions({ activityId }))
  return (
    <Load query={choice}>
      {(data) => {
        const { options, picked, canAnswer, learner, responses, results, waitsForClose } = data
        const mine = options
          .filter((option) => picked.includes(option.id))
          .map((option) => option.text)
          .join(', ')
        const answered = picked.length > 0
        return (
          <div className="space-y-6">
            {responses !== null && (
              <p>
                <TextLink to={`/activities/${activityId}/choice-responses`}>
                  {responses === 0 ? 'No responses yet' : responses === 1 ? 'View 1 response' : `View ${responses} responses`}
                </TextLink>
              </p>
            )}
            {answered && !canAnswer && <Alert tone="success">Your selection: {mine}</Alert>}
            {(canAnswer || !answered) && <Pick activityId={activityId} choice={data} />}
            <p role="status" className="text-sm text-muted empty:hidden">
              {answered && canAnswer && `Saved: ${mine}. You can change it while this choice is open.`}
              {learner && !answered && !canAnswer && 'You did not answer.'}
            </p>
            {results && <Results results={results} />}
            {waitsForClose && <p className="text-muted">The results are shown after this choice closes.</p>}
          </div>
        )
      }}
    </Load>
  )
}

function Pick({ activityId, choice: { layout, multiple, options, picked, canAnswer } }: { activityId: number; choice: ChoiceAnswer }) {
  const form = useForm(pick, trpc.resources.pick.mutationOptions(), { values: { picked }, input: (values) => ({ activityId, ...values }), saved: 'Your choice has been saved.' })
  const remove = useMutation(trpc.resources.removePick.mutationOptions({ ...told, onSuccess: () => form.reset({ picked: [] }) }))
  const shown = {
    inline: layout === 'horizontal',
    disabled: !canAnswer,
    options: options.map(({ id, text, isFull }) => ({ value: id, label: isFull ? `${text} (full)` : text, disabled: isFull })),
  }
  const field = form.field('picked')
  return (
    <Form form={form}>
      {multiple ? (
        <CheckboxGroup label="Pick one or more" {...shown} {...field} />
      ) : (
        <RadioGroup label="Pick one" {...shown} {...field} value={field.value?.[0]} onChange={(id: number) => form.set('picked', [id])} />
      )}
      {canAnswer && (
        <div className="flex flex-wrap items-center gap-2">
          <Submit>Save my choice</Submit>
          {picked.length > 0 && (
            <Button
              variant="ghost"
              busy={remove.isPending}
              confirm="Remove your choice? You can pick again while this choice is open."
              onClick={() => remove.mutate({ activityId })}
            >
              Remove my choice
            </Button>
          )}
        </div>
      )}
    </Form>
  )
}

function Results({ results: { people, rows, waiting } }: { results: NonNullable<ChoiceAnswer['results']> }) {
  const named = rows.some((row) => row.names !== null)
  return (
    <section className="space-y-3">
      <Heading>Results</Heading>
      <p className="text-muted">{peopleAnswered(people)}</p>
      <Table
        label="Results"
        head={
          <>
            <th scope="col">Option</th>
            <th scope="col">Responses</th>
            <th scope="col">Share</th>
            {named && <th scope="col">People</th>}
          </>
        }
      >
        {rows.map(({ id, text, count, percent, names }) => (
          <tr key={id}>
            <th scope="row" className="min-w-24 wrap-anywhere">
              {text}
            </th>
            <td className="tabular-nums">{count}</td>
            <td className="min-w-20">
              <span className="tabular-nums">{percent}%</span>
              <div className="strand mt-1 h-2!" aria-hidden="true">
                <div className="strand-done" style={{ width: `${percent}%` }} />
              </div>
            </td>
            {names && <td className="min-w-40 wrap-anywhere">{names.join(', ')}</td>}
          </tr>
        ))}
        {waiting && (
          <tr>
            <th scope="row">Not answered yet</th>
            <td className="tabular-nums">{waiting.count}</td>
            <td />
            {named && <td className="min-w-40 wrap-anywhere">{waiting.names?.join(', ')}</td>}
          </tr>
        )}
      </Table>
    </section>
  )
}
