import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router'
import { count, type PanelItem, stateLabel } from '../../../shared/quizzes.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Alert, Button, Heading, Load, Modal, ModalButtons, ModalClose, Table, TextLink, Time } from '../../ui/index.ts'
import { AttemptHeader, Beside, Clock, Ended, Flagged, goTo, idOf, NotSaved, notSaved, Panel, Stuck, useEnd } from './attempt-parts.tsx'
import type { Keeper } from './keeper.ts'
import { useKeeper } from './use-keeper.ts'

type Open = Extract<Answer['quizzes']['summary'], { where: 'open' }>
type End = ReturnType<typeof useEnd>

/** The last look before submitting. */
export default function SummaryPage() {
  const id = useNumber('attempt')
  const query = useQuery(trpc.quizzes.summary.queryOptions({ id }))
  const keeper = useKeeper(id)
  const end = useEnd(id, keeper)
  if (end.over) return <Ended over={end.over} keeper={keeper} />
  return (
    <Load query={query} whole>
      {(summary) =>
        summary.where === 'over' ? (
          <Ended over={summary} keeper={keeper} />
        ) : (
          <Summary summary={summary} keeper={keeper} end={end}>
            <Clock clock={summary.clock} since={query.dataUpdatedAt} onSoon={end.onSoon} onEnd={end.onEnd} />
          </Summary>
        )
      }
    </Load>
  )
}

function Summary({ summary, keeper, end, children: clock }: { summary: Open; keeper: Keeper; end: End; children: ReactNode }) {
  const { id, activity, sequential, lateUntil, panel, person } = summary
  useFrame({ courseId: activity.course_id, activityId: activity.id })
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const submit = useMutation(trpc.quizzes.submit.mutationOptions({ onSuccess: end.setOver }))
  const [saving, setSaving] = useState(false)

  const questions = panel.filter((item) => item.state !== 'information')
  const empty = questions.filter((item) => item.state === 'unanswered').length
  const address = (item: PanelItem) => (lateUntil || sequential ? null : `/attempts/${id}?page=${item.page}#${idOf(item)}`)

  const finish = async () => {
    setSaving(true)
    await keeper.flush()
    setSaving(false)
    // Nobody can do anything about an answer that came too late. The page after this one shows it.
    if (keeper.unsaved.every(([, { refused }]) => refused?.why === 'over')) return submit.mutate({ id })
    setAsking(false)
    goTo(notSaved)
  }

  return (
    <>
      <AttemptHeader activity={activity} here="Summary of attempt" />
      <Stuck keeper={keeper} />
      {!keeper.stuck && <NotSaved answers={keeper.unsaved.filter(([, { refused }]) => refused)} keeper={keeper} />}
      <Beside panel={<Panel items={panel} open here={null} person={person} before={clock} address={address} onPick={(item) => navigate(address(item) ?? '')} />}>
        <Heading className="text-2xl/8">Summary of attempt</Heading>
        {lateUntil ? (
          <Alert tone="warning">
            Your time is up, so answers can no longer change. Submit the attempt before <Time value={lateUntil} /> or it does not count.
          </Alert>
        ) : (
          empty > 0 && <Alert tone="warning">{count(empty, 'question has', 'questions have')} no answer yet.</Alert>
        )}

        <Table
          label="Summary of attempt"
          head={
            <>
              <th scope="col">Question</th>
              <th scope="col">Status</th>
            </>
          }
        >
          {panel.flatMap((item) => [
            item.heading && (
              <tr key={`heading-${item.id}`}>
                <th scope="colgroup" colSpan={2} className="font-bold!">
                  {item.heading}
                </th>
              </tr>
            ),
            item.state !== 'information' && (
              <tr key={item.id}>
                <th scope="row">
                  {address(item) ? (
                    <TextLink to={address(item) as string}>
                      <span className="sr-only">Question </span>
                      {item.number}
                    </TextLink>
                  ) : (
                    item.number
                  )}
                  {item.flagged && <Flagged className="ms-2 font-normal" />}
                </th>
                <td>{stateLabel(item.state, true)}</td>
              </tr>
            ),
          ])}
        </Table>

        <div className="flex flex-wrap justify-center gap-2">
          {!lateUntil && <Button to={`/attempts/${id}`}>Return to attempt</Button>}
          <Modal
            title="Submit all your answers and finish?"
            open={asking}
            onOpenChange={setAsking}
            trigger={
              <Button variant="primary" disabled={end.ending}>
                Submit all and finish
              </Button>
            }
          >
            <p>Once you submit, you cannot change your answers in this attempt.</p>
            {empty > 0 && <p className="mt-2 font-medium">Questions without an answer: {empty}</p>}
            {submit.error && (
              <Alert tone="danger" role="alert" className="mt-4">
                {failure(submit.error).message}
              </Alert>
            )}
            <ModalButtons>
              <ModalClose>
                <Button>Cancel</Button>
              </ModalClose>
              <Button variant="primary" busy={saving || submit.isPending} onClick={finish}>
                Submit all and finish
              </Button>
            </ModalButtons>
          </Modal>
        </div>
      </Beside>
    </>
  )
}
