import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { answerMove } from '../../../shared/resources.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Button, Checkbox, Form, Select, Submit, Table, useForm, useList } from '../../ui/index.ts'
import { peopleAnswered } from './parts.tsx'

type ResponsesAnswer = Answer['resources']['responses']

/** Who picked what. Staff always see names here, whatever is published to students. */
export default function Responses() {
  const activityId = useNumber('activity')
  const [list, setList] = useList({ group: 0 })
  const query = useQuery(trpc.resources.responses.queryOptions({ activityId, group: list.group || null }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={query} heading="Responses">
      {({ people, groups: { mode, chosen, options, everyone }, ...rest }) => (
        <div className="space-y-6">
          {mode !== 'none' && options.length === 0 && !everyone && <p className="text-muted">You are not in a group.</p>}
          {options.length > 0 && (
            <Select
              className="max-w-xs"
              label={mode === 'separate' ? 'Separate groups' : 'Visible groups'}
              empty={everyone ? 'All participants' : 'All my groups'}
              options={options.map(({ id, name }) => ({ value: id, label: name }))}
              value={chosen}
              onChange={(group: number | null) => setList({ group: group ?? 0 })}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted">{peopleAnswered(people)}</p>
            {people > 0 && (
              <Button icon="arrow-down-tray" href={`/activities/${activityId}/choice-responses/export${chosen === null ? '' : `?group=${chosen}`}`}>
                Download as CSV
              </Button>
            )}
          </div>
          <Answers key={chosen} activityId={activityId} {...rest} />
        </div>
      )}
    </ActivityPage>
  )
}

function Answers({ activityId, options, waiting, canChange }: { activityId: number } & Pick<ResponsesAnswer, 'options' | 'waiting' | 'canChange'>) {
  const [ticked, setTicked] = useState<number[]>([])
  // Somebody else may have deleted or changed one of them.
  const answers = ticked.filter((id) => options.some((option) => option.answers.some((answer) => answer.id === id)))
  const clear = () => setTicked([])
  const move = useForm(answerMove, trpc.resources.moveResponses.mutationOptions(), {
    values: { to: null as unknown as number },
    input: ({ to }) => ({ activityId, answers, to }),
    done: clear,
  })
  const remove = useMutation(trpc.resources.deleteResponses.mutationOptions({ ...told, onSuccess: clear }))

  return (
    <div className="space-y-4">
      <Table
        label="Responses"
        head={
          <>
            <th scope="col">Option</th>
            <th scope="col">Responses</th>
            <th scope="col">People</th>
          </>
        }
      >
        {options.map(({ id: optionId, text, most, answers: own }) => (
          <tr key={optionId}>
            <th scope="row" className="min-w-28 wrap-anywhere">
              {text}
            </th>
            <td className="whitespace-nowrap tabular-nums">{most === null ? own.length : `${own.length} of ${most}`}</td>
            <td className="min-w-40">
              <ul className="space-y-1">
                {own.map(({ id, name }) => (
                  <li key={id}>
                    {canChange ? (
                      <Checkbox label={name} value={answers.includes(id)} onChange={(on: boolean) => setTicked(on ? [...answers, id] : answers.filter((one) => one !== id))} />
                    ) : (
                      name
                    )}
                  </li>
                ))}
              </ul>
            </td>
          </tr>
        ))}
        <tr>
          <th scope="row">Not answered yet</th>
          <td className="tabular-nums">{waiting.length}</td>
          <td className="wrap-anywhere">{waiting.join(', ')}</td>
        </tr>
      </Table>

      {canChange && options.some((option) => option.answers.length > 0) && (
        <Form form={move} className="flex flex-wrap items-end gap-3">
          <Select
            label="Move the selected responses to"
            className="w-full sm:w-72"
            empty="Choose an option"
            options={options.map(({ id, text }) => ({ value: id, label: text }))}
            {...move.field('to')}
          />
          <Submit variant="default" disabled={answers.length === 0}>
            Move selected
          </Submit>
          <Button
            variant="danger"
            className="ms-auto"
            busy={remove.isPending}
            disabled={answers.length === 0}
            confirm="Delete the selected responses? This cannot be undone."
            onClick={() => remove.mutate({ activityId, answers })}
          >
            Delete selected
          </Button>
        </Form>
      )}
    </div>
  )
}
