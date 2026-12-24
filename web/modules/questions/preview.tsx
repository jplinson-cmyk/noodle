import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { round } from '../../../shared/grades.ts'
import { type Behaviour, behaviours, type Response } from '../../../shared/questions.ts'
import { previewSettings } from '../../../shared/questions-pages.ts'
import { stateLabel } from '../../../shared/quizzes.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Button, Card, Checkbox, FormSection, Input, Markdown, Select, toast } from '../../ui/index.ts'
import { BankPage, once, useParam } from './parts.tsx'
import { QuestionInput } from './question-input.tsx'
import { QuestionReview } from './question-review.tsx'

type Start = Answer['questions']['preview']
type Step = Answer['questions']['previewFinish']
type Look = { mark: number | null; answer: boolean; feedback: boolean }

/** Staff try a question out. Nothing is saved. ?version= shows an earlier one. */
export default function Preview() {
  const [courseId, questionId, version] = [useNumber('course'), useNumber('question'), useParam('version')]
  const [behaviour, setBehaviour] = useState<Behaviour>('deferred')
  const preview = useQuery(trpc.questions.preview.queryOptions({ courseId, questionId, version, behaviour }, { ...once, placeholderData: keepPreviousData }))
  const [changed, setLook] = useState<Partial<Look>>({})
  const look: Look = { mark: preview.data?.mark ?? null, answer: true, feedback: true, ...changed }
  const wrongMark = previewSettings.shape.mark.safeParse(look.mark).error?.issues[0]?.message

  return (
    <BankPage
      query={preview}
      title={`Preview: ${preview.data?.name}`}
      crumbs={[{ label: 'Preview' }]}
      tabs={false}
      about={`Version ${preview.data?.number}. Nothing you enter is saved.`}
    >
      {(start) => (
        <>
          <Try key={start.held} courseId={courseId} start={start} look={look} wrongMark={wrongMark} restart={() => preview.refetch()} />
          <div className="mt-6">
            <FormSection title="Preview options">
              <Select
                label="How questions behave"
                description="Changing this starts again."
                selectClass="max-w-sm"
                options={Object.fromEntries(Object.entries(behaviours).map(([key, { label }]) => [key, label]))}
                value={behaviour}
                onChange={setBehaviour}
              />
              <Input
                type="number"
                min={0}
                step="any"
                inputClass="max-w-32"
                label="Marked out of"
                value={look.mark}
                error={wrongMark}
                onChange={(mark: number | null) => setLook({ ...changed, mark })}
              />
              <Checkbox label="Show the right answer" value={look.answer} onChange={(answer: boolean) => setLook({ ...changed, answer })} />
              <Checkbox label="Show feedback" value={look.feedback} onChange={(feedback: boolean) => setLook({ ...changed, feedback })} />
            </FormSection>
          </div>
        </>
      )}
    </BankPage>
  )
}

/** One try, from the empty question to its result. */
function Try({ courseId, start, look, wrongMark, restart }: { courseId: number; start: Start; look: Look; wrongMark?: string; restart: () => void }) {
  const navigate = useNavigate()
  const [step, setStep] = useState<Step>(start)
  const [response, setResponse] = useState<Response | null>(null)
  const [problem, setProblem] = useState<string>()
  const onError = (error: unknown) => {
    const { message, fields } = failure(error)
    setProblem(fields.answer)
    if (!fields.answer) toast(message, 'danger')
  }
  const next = { onSuccess: setStep, onError }
  const check = useMutation(trpc.questions.previewCheck.mutationOptions(next))
  const finish = useMutation(trpc.questions.previewFinish.mutationOptions(next))
  const fill = useMutation(trpc.questions.previewFill.mutationOptions({ onSuccess: setResponse, onError }))
  const again = useMutation(
    trpc.questions.previewAgain.mutationOptions({
      onSuccess(next) {
        setStep(next.step)
        setResponse(next.response)
      },
      onError,
    }),
  )
  const busy = [check, finish, fill, again].some((one) => one.isPending)
  const { question } = start
  const { held, last, hinting, result } = step
  const send = { courseId, held, response }
  const plain = question.type === 'description'

  return (
    <>
      <Card>
        {result ? (
          <>
            <p role="status" className="mb-4 font-medium">
              {plain
                ? 'This text has no answer and no mark.'
                : result.share === null
                  ? 'A person marks this question.'
                  : `Mark ${round(result.share * (look.mark ?? 0), 5)} out of ${look.mark ?? 0}`}
            </p>
            <QuestionReview review={{ ...result.review, ...(look.answer ? {} : { rightAnswer: '', rightOptions: [] }), ...(look.feedback ? {} : { feedback: [] }) }} />
          </>
        ) : (
          <QuestionInput
            question={question}
            value={response}
            locked={hinting}
            error={problem}
            onChange={(response) => {
              setResponse(response)
              setProblem(undefined)
            }}
          />
        )}
        {!result && last && (
          <div role="status" className="mt-4 space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
            <p className="font-semibold">Last check: {stateLabel(last.state, false)}</p>
            {look.feedback && last.feedback.map((text) => <Markdown key={text} text={text} />)}
            {last.hint && <Markdown text={last.hint} />}
            {last.right !== null && <p>Right so far: {last.right}</p>}
            {hinting && (
              <>
                <p>Tries left: {last.left}</p>
                <Button disabled={busy} onClick={() => again.mutate(send)}>
                  Try again
                </Button>
              </>
            )}
          </div>
        )}
        {!result && step.canCheck && (
          <Button className="mt-4" disabled={busy} onClick={() => check.mutate(send)}>
            Check
          </Button>
        )}
      </Card>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={restart}>
          Start again
        </Button>
        {!result && !hinting && !plain && question.type !== 'essay' && (
          <Button disabled={busy} onClick={() => fill.mutate({ courseId, held })}>
            Fill in right answers
          </Button>
        )}
        {!result && (
          <Button variant="primary" disabled={busy || wrongMark !== undefined} onClick={() => finish.mutate(send)}>
            Submit and finish
          </Button>
        )}
        <Button
          onClick={() => {
            // Works only in a tab that was opened for this.
            window.close()
            navigate(`/courses/${courseId}/questions`)
          }}
        >
          Close preview
        </Button>
      </div>
    </>
  )
}
