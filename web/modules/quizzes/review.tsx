import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { duration, type MarkInput, markInput, markProblem, points, secondsBetween, typedMark } from '../../../shared/quizzes.ts'
import { useHashTarget, useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Badge, Button, Form, Heading, Input, LinkButton, Load, Markdown, Modal, ModalButtons, ModalClose, Submit, Textarea, TextLink, Time, useForm } from '../../ui/index.ts'
import { QuestionReview } from '../questions/question-review.tsx'
import { AttemptHeader, Beside, firstQuestion, goTo, idOf, Panel, QuestionBlock, StatusFromBefore } from './attempt-parts.tsx'

type ReviewData = Answer['quizzes']['review']
type Reviewed = ReviewData['questions'][number]

export default function ReviewPage() {
  const query = useQuery(trpc.quizzes.review.queryOptions({ id: useNumber('attempt') }))
  return (
    <Load query={query} whole>
      {(attempt) => <ReviewAttempt attempt={attempt} />}
    </Load>
  )
}

/** A finished attempt, with as much of it as the settings of the quiz let this person see. */
function ReviewAttempt({ attempt }: { attempt: ReviewData }) {
  const { activity, decimals, person, student, status, panel, questions, canMark } = attempt
  useFrame({ courseId: activity.course_id, activityId: activity.id })
  /** Null: all questions on one page. */
  const [page, setPage] = useState<number | null>(null)
  const pages = Math.max(1, ...panel.map((item) => item.page))
  const back = student === null ? `/activities/${activity.id}` : `/activities/${activity.id}/reports`
  const show = (to: number | null, target = firstQuestion) => {
    setPage(to)
    goTo(target)
  }
  // Links from the reports go to one question.
  useHashTarget()

  return (
    <>
      <AttemptHeader activity={activity} here={`Attempt ${attempt.number}`}>
        {student !== null && <p>Attempt by {student}</p>}
      </AttemptHeader>
      <StatusFromBefore />
      <Beside
        panel={
          <Panel
            items={panel}
            open={status === 'in_progress'}
            here={page}
            person={person}
            address={(item) => `#${idOf(item)}`}
            onPick={(item) => show(page && item.page, idOf(item))}
          >
            {pages > 1 && (
              <LinkButton className="block text-start" onClick={() => show(page === null ? 1 : null)}>
                {page === null ? 'Show one page at a time' : 'Show all questions on one page'}
              </LinkButton>
            )}
            <TextLink to={back} className="mt-1 block">
              Finish review
            </TextLink>
          </Panel>
        }
      >
        <Facts attempt={attempt} />
        {questions
          .filter((question) => page === null || question.page === page)
          .map((question) => (
            <QuestionBlock key={question.id} item={question} open={status === 'in_progress'} decimals={decimals}>
              <QuestionReview review={question.review} mine={student === null} />
              {question.comment && (
                <div className="mt-4 rounded-md border border-line bg-surface px-4 py-3">
                  <Heading level={4}>Comment</Heading>
                  <Markdown className="mt-1" text={question.comment} />
                </div>
              )}
              {canMark && question.state !== 'information' && (
                <Modal
                  title="Make comment or override mark"
                  size="sm"
                  trigger={
                    <LinkButton className="mt-4">
                      Make comment or override mark<span className="sr-only"> for question {question.number}</span>
                    </LinkButton>
                  }
                >
                  {(close) => <MarkForm attemptId={attempt.id} question={question} close={close} />}
                </Modal>
              )}
            </QuestionBlock>
          ))}
        <div className="flex flex-wrap justify-end gap-2">
          {page !== null && page > 1 && <Button onClick={() => show(page - 1)}>Previous page</Button>}
          {page !== null && page < pages && <Button onClick={() => show(page + 1)}>Next page</Button>}
          <Button variant="primary" to={back}>
            Finish review
          </Button>
        </div>
      </Beside>
    </>
  )
}

const states: Partial<Record<ReviewData['status'], string>> = { in_progress: 'Still in progress', abandoned: 'Never submitted' }

function Facts({ attempt: { status, started_at, submitted_at, late, overLimit, result, waits, overall, decimals } }: { attempt: ReviewData }) {
  const taken = secondsBetween(started_at, submitted_at)
  return (
    <div className="overflow-hidden rounded-md border border-line bg-surface">
      <table className="data-table">
        <caption className="sr-only">About this attempt</caption>
        <tbody className="[&_th]:w-1/3 [&_th]:font-bold!">
          <tr>
            <th scope="row">Started on</th>
            <td>
              <Time value={started_at} />
            </td>
          </tr>
          <tr>
            <th scope="row">State</th>
            <td>{states[status] ?? 'Finished'}</td>
          </tr>
          {submitted_at && (
            <tr>
              <th scope="row">Completed on</th>
              <td>
                <Time value={submitted_at} /> {late && <Badge tone="warning">Overdue</Badge>}
              </td>
            </tr>
          )}
          {taken !== null && (
            <tr>
              <th scope="row">Time taken</th>
              <td>
                {duration(taken)} {overLimit && <Badge tone="warning">Over the time limit</Badge>}
              </td>
            </tr>
          )}
          {result && (
            <>
              <tr>
                <th scope="row">Marks</th>
                <td>
                  {points(result.earned, decimals)}/{points(result.possible, decimals)}
                </td>
              </tr>
              <tr>
                <th scope="row">Grade</th>
                <td>
                  {points(result.grade, result.decimals)} out of {points(result.maximum, result.decimals)} (<strong>{Number(points(result.share * 100, result.decimals))}%</strong>)
                </td>
              </tr>
            </>
          )}
          {waits && (
            <tr>
              <th scope="row">Grade</th>
              <td>Not yet graded</td>
            </tr>
          )}
          {overall && (
            <tr>
              <th scope="row">Feedback</th>
              <td>
                <Markdown text={overall} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function MarkForm({ attemptId, question: { id, points, max_points, comment, review, needsMark }, close }: { attemptId: number; question: Reviewed; close: () => void }) {
  const isEssay = review.question.type === 'essay'
  const schema = markInput.superRefine((typed: MarkInput, ctx) => {
    const message = markProblem(typed.points, max_points, needsMark)
    if (message) ctx.addIssue({ code: 'custom', path: ['points'], message })
  })
  const [was, setWas] = useState<MarkInput | null>({ points: typedMark(points), comment: comment ?? '' })
  // The rest was checked here, so this error says that another person marked it too. The next time it is replaced.
  const clash = (error: unknown) => failure(error).fields.points && setWas(null)
  const form = useForm(schema, trpc.quizzes.mark.mutationOptions({ onError: clash }), {
    values: { points: typedMark(points), comment: comment ?? '' },
    input: (typed) => ({ ...typed, id: attemptId, answerId: id, was }),
    saved: 'Mark saved.',
    done: close,
  })
  return (
    <Form form={form}>
      <Textarea label="Comment" rows={5} {...form.field('comment')} />
      <Input
        label={`Mark out of ${max_points}`}
        inputMode="decimal"
        inputClass="max-w-40"
        description={isEssay ? undefined : 'Clear it to go back to the automatic mark.'}
        {...form.field('points')}
      />
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit />
      </ModalButtons>
    </Form>
  )
}
