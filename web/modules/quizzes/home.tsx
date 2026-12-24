import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { z } from 'zod'
import { count, gradingMethods, points } from '../../../shared/quizzes.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { Alert, Badge, Button, Form, Heading, Input, Load, Markdown, Modal, ModalButtons, ModalClose, Submit, Table, TextLink, Time, useForm } from '../../ui/index.ts'
import { StatusFromBefore } from './attempt-parts.tsx'

type Home = Answer['quizzes']['home']

/** What stands on the page of the activity: the rules, the way in, and the attempts of this student. */
export default function QuizHome({ activityId }: { activityId: number }) {
  const query = useQuery(trpc.quizzes.home.queryOptions({ activityId }))
  return (
    <Load query={query}>
      {(home) => (
        <div className="space-y-6">
          <StatusFromBefore />
          {home.staff && <ForStaff activityId={activityId} staff={home.staff} />}
          {home.overdue && (
            <Alert tone="warning">
              <strong>Overdue.</strong> This quiz was due on <Time value={home.overdue} />. You can still attempt it.
            </Alert>
          )}
          <div>
            <WayIn activityId={activityId} home={home} />
            <Rules home={home} />
            {home.staff && (
              <p className="mt-4">
                <TextLink to={`/activities/${activityId}/reports`}>Attempts: {home.staff.attempts}</TextLink>
              </p>
            )}
          </div>
          {home.attempts.length > 0 && <Attempts home={home} />}
        </div>
      )}
    </Load>
  )
}

function ForStaff({ activityId, staff }: { activityId: number; staff: NonNullable<Home['staff']> }) {
  return (
    <>
      {staff.problem && <Alert tone="warning">{staff.problem}</Alert>}
      {staff.silentCheck && (
        <Alert tone="warning">Students can check an answer but see no result. In the settings, under Review options, tick what they may see during the attempt.</Alert>
      )}
      {!staff.problem && (
        <Button variant="primary" to={`/activities/${activityId}/preview`}>
          Preview quiz
        </Button>
      )}
    </>
  )
}

function WayIn({ activityId, home }: { activityId: number; home: Home }) {
  const { canTake, running, refusal, limits, opensLater, closed } = home
  const text = (content: ReactNode) => <p className="mb-4 font-medium">{content}</p>
  if (!canTake) {
    if (opensLater)
      return text(
        <>
          This quiz will open on <Time value={opensLater} />.
        </>,
      )
    return (
      closed &&
      text(
        <>
          This quiz closed on <Time value={closed} />.
        </>,
      )
    )
  }
  if (running) {
    return (
      <div className="mb-4">
        <Button variant="primary" to={running.late ? `/attempts/${running.id}/summary` : `/attempts/${running.id}`}>
          Continue your attempt
        </Button>
        {running.until && (
          <p className="mt-2 text-sm text-muted">
            {running.late ? 'Your time is up. Submit before' : 'Ends'} <Time value={running.until} />
          </p>
        )}
      </div>
    )
  }
  if (refusal) return text(refusal)
  const verb = home.attempts.length === 0 ? 'Attempt quiz' : 'Re-attempt quiz'
  return (
    <div className="mb-4">
      {limits.minutes || limits.password ? <AskFirst activityId={activityId} verb={verb} limits={limits} /> : <StartNow activityId={activityId} verb={verb} />}
    </div>
  )
}

function StartNow({ activityId, verb }: { activityId: number; verb: string }) {
  const navigate = useNavigate()
  const start = useMutation(trpc.quizzes.start.mutationOptions({ ...told, onSuccess: ({ attemptId }) => navigate(`/attempts/${attemptId}`) }))
  return (
    <Button variant="primary" busy={start.isPending || start.isSuccess} onClick={() => start.mutate({ activityId })}>
      {verb}
    </Button>
  )
}

const AskFirst = ({ activityId, verb, limits }: { activityId: number; verb: string; limits: Home['limits'] }) => (
  <Modal title="Start attempt" trigger={<Button variant="primary">{verb}</Button>}>
    <StartForm activityId={activityId} limits={limits} />
  </Modal>
)

const passwordInput = z.object({ password: z.string() })

function StartForm({ activityId, limits: { minutes, password } }: { activityId: number; limits: Home['limits'] }) {
  const navigate = useNavigate()
  const form = useForm(passwordInput, trpc.quizzes.start.mutationOptions(), {
    values: { password: '' },
    input: (typed) => ({ ...typed, activityId }),
    done: ({ attemptId }) => navigate(`/attempts/${attemptId}`),
  })
  return (
    <Form form={form} className="space-y-4">
      {minutes && <p>You have {count(minutes, 'minute')}. The clock starts when you press Start attempt and cannot be paused, so finish before it runs out.</p>}
      {password && (
        <>
          <p>To attempt this quiz you need its password.</p>
          <Input type="password" label="Quiz password" autoComplete="off" {...form.field('password')} />
        </>
      )}
      <ModalButtons>
        <ModalClose>
          <Button>Cancel</Button>
        </ModalClose>
        <Submit>Start attempt</Submit>
      </ModalButtons>
    </Form>
  )
}

function Rules({ home: { limits, method, pass, maximum, decimals } }: { home: Home }) {
  const own = { Opens: limits.opens_at, Due: limits.due_at, Closes: limits.closes_at }
  return (
    <ul className="space-y-1">
      <li>Attempts allowed: {limits.attempts ?? 'Unlimited'}</li>
      {Object.entries(own).map(
        ([word, date]) =>
          date && (
            <li key={word}>
              {word} for you on <Time value={date} />
            </li>
          ),
      )}
      {limits.minutes && <li>Time limit: {count(limits.minutes, 'minute')}</li>}
      {limits.attempts !== 1 && <li>Grading method: {gradingMethods[method]}</li>}
      {pass !== null && (
        <li>
          Grade to pass: {points(pass, decimals.grade)} out of {points(maximum, decimals.grade)}
        </li>
      )}
      {limits.password && <li>A password is needed to start.</li>}
    </ul>
  )
}

const states: Partial<Record<Home['attempts'][number]['status'], string>> = { in_progress: 'In progress', abandoned: 'Never submitted' }

function Attempts({ home: { attempts, showsMarks, maximum, method, grade, overall, decimals } }: { home: Home }) {
  return (
    <section aria-labelledby="past-attempts">
      <h2 id="past-attempts" className="mb-3 text-2xl/8 font-bold">
        Your attempts
      </h2>
      <Table
        label="Your attempts"
        head={
          <>
            <th scope="col">Attempt</th>
            <th scope="col">State</th>
            {showsMarks && (
              <>
                <th scope="col">Marks</th>
                <th scope="col">Grade out of {points(maximum, decimals.grade)}</th>
              </>
            )}
            <th scope="col">Review</th>
          </>
        }
      >
        {attempts.map(({ id, number, status, submitted_at, late, marks, canReview }) => (
          <tr key={id}>
            <td>{number}</td>
            <td>
              {states[status] ?? 'Finished'}
              {!states[status] && submitted_at && (
                <span className="block text-sm text-muted">
                  Submitted <Time value={submitted_at} />
                </span>
              )}
              {!states[status] && late && <Badge tone="warning">Overdue</Badge>}
            </td>
            {showsMarks &&
              (marks ? (
                <>
                  <td>
                    {points(marks.earned, decimals.marks)} / {points(marks.possible, decimals.marks)}
                  </td>
                  <td>{marks.grade === null ? '\u2013' : points(marks.grade, decimals.grade)}</td>
                </>
              ) : (
                <td colSpan={2}>{status === 'submitted' ? 'Not yet graded' : '\u2013'}</td>
              ))}
            <td>
              {canReview ? (
                <TextLink to={`/attempts/${id}/review`}>
                  Review<span className="sr-only"> attempt {number}</span>
                </TextLink>
              ) : (
                status !== 'in_progress' && <span className="text-muted">Not available</span>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {grade !== null && (
        <p className="mt-4 text-xl/7 font-bold">
          {gradingMethods[method]}: {points(grade, decimals.grade)} / {points(maximum, decimals.grade)}
        </p>
      )}
      {overall && (
        <>
          <Heading level={3} className="mt-4">
            Overall feedback
          </Heading>
          <Markdown className="mt-1" text={overall} />
        </>
      )}
    </section>
  )
}
