import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Navigate } from 'react-router'
import { answerForm, numbersOf, pagesOf } from '../../../shared/feedback.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Alert, Button, Card, Form, Markdown, Progress, Submit, useForm } from '../../ui/index.ts'
import { promise, Question } from './parts.tsx'

type Survey = Answer['feedback']['form']
type Sent = Answer['feedback']['send']

/** Answering the questions, page by page. For staff a preview. */
export default function AnswerFeedback() {
  const activityId = useNumber('activity')
  // Asked again by itself, the questions could change while somebody is writing.
  const survey = useQuery(trpc.feedback.form.queryOptions({ activityId }, { staleTime: 'static', gcTime: 0 }))
  if (survey.data?.mayAnswer === false) return <Navigate to={`/activities/${activityId}`} replace />
  return (
    <ActivityPage activityId={activityId} query={survey} heading={survey.data?.preview ? 'Preview' : null}>
      {(survey, { course }) => <Answering activityId={activityId} courseId={course.id} start={survey} />}
    </ActivityPage>
  )
}

function Answering({ activityId, courseId, start }: { activityId: number; courseId: number; start: Survey }) {
  const [survey, setSurvey] = useState(start)
  const [page, setPage] = useState(0)
  const [sent, setSent] = useState<Sent | null>(null)
  const card = useRef<HTMLDivElement>(null)

  const { preview, anonymous, numbered, items } = survey
  const pages = pagesOf(items)
  const here = pages[page] ?? []
  const last = page >= pages.length - 1
  const numbers = numbersOf(items)

  /** The next thing begins at the top, for the eyes and for a screen reader. */
  const turn = (change: () => void) => {
    flushSync(change)
    card.current?.focus({ preventScroll: true })
    card.current?.scrollIntoView()
  }

  async function send({ answers }: { answers: Record<string, string | string[] | null> }): Promise<Sent | null> {
    if (preview || !last) return null
    try {
      return await api.feedback.send.mutate({ activityId, anonymous, answers })
    } catch (error) {
      // The teacher may have changed the survey meanwhile. What was written stays.
      const now = await api.feedback.form.query({ activityId }).catch(() => null)
      const current = now?.mayAnswer ? now : survey
      const pages = pagesOf(current.items)
      const { fields } = failure(error)
      const wrong = pages.findIndex((page) => page.some(({ id }) => fields[`answers.${id}`]))
      setSurvey(current)
      setPage(wrong >= 0 ? wrong : Math.min(page, pages.length - 1))
      throw error
    }
  }

  // The rules of this page only: nobody should hear about a question they have not seen.
  const form = useForm(
    answerForm(here),
    { mutationFn: send },
    {
      values: { answers: {} },
      done(sent) {
        if (sent) turn(() => setSent(sent))
        else if (!last) turn(() => setPage(page + 1))
      },
    },
  )

  return (
    <Card ref={card} tabIndex={-1} className="scroll-mt-24 outline-none">
      {sent ? (
        <Thanks activityId={activityId} courseId={courseId} sent={sent} />
      ) : (
        <Form form={form} className="flex flex-col gap-8">
          <p className="text-sm text-muted">
            {promise(anonymous)}
            {here.some((item) => item.is_required) && (
              <span className="ms-2 inline-block">
                <span className="required-mark" aria-hidden="true" /> means you must answer.
              </span>
            )}
          </p>
          {pages.length > 1 && <Progress value={(100 * (page + 1)) / pages.length} label={`Page ${page + 1} of ${pages.length}`} />}
          {here.map((item) => (
            <Question key={item.id} item={item} number={numbered ? numbers.get(item.id) : undefined} field={form.field(`answers.${item.id}`)} />
          ))}
          <div className="flex flex-wrap gap-2">
            {page > 0 && (
              <Button
                onClick={() =>
                  turn(() => {
                    // Keeps what was written and drops the messages of the page that is left.
                    form.reset(form.values)
                    setPage(page - 1)
                  })
                }
              >
                Previous page
              </Button>
            )}
            {!last ? <Submit>Next page</Submit> : !preview && <Submit>Submit your answers</Submit>}
            <Button variant="ghost" to={`/activities/${activityId}`}>
              {preview ? 'Close preview' : 'Cancel'}
            </Button>
          </div>
        </Form>
      )}
    </Card>
  )
}

const Thanks = ({ activityId, courseId, sent: { message, nextUrl, showsResults } }: { activityId: number; courseId: number; sent: Sent }) => (
  <div className="space-y-4">
    <Alert tone="success">Your answers were sent.</Alert>
    {message && <Markdown text={message} />}
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" {...(nextUrl ? { href: nextUrl } : { to: `/courses/${courseId}` })}>
        Continue
      </Button>
      {showsResults && <Button to={`/activities/${activityId}/feedback/analysis`}>See the results</Button>}
    </div>
  </div>
)
