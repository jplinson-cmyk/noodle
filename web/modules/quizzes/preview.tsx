import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { Response } from '../../../shared/questions.ts'
import { type PanelItem, points } from '../../../shared/quizzes.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Alert, Button, Load } from '../../ui/index.ts'
import { once } from '../questions/parts.tsx'
import { QuestionInput } from '../questions/question-input.tsx'
import { QuestionReview } from '../questions/question-review.tsx'
import { AttemptHeader, Beside, firstQuestion, goTo, idOf, Panel, QuestionBlock } from './attempt-parts.tsx'
import { inWords } from './keeper.ts'

type Drawn = Answer['quizzes']['previewStart']

/** Teachers go through the quiz as students see it. Nothing is saved. */
export default function PreviewPage() {
  const activityId = useNumber('activity')
  // Asked once: other questions could be drawn while somebody answers these.
  const query = useQuery({ queryKey: ['quiz-preview', activityId], queryFn: () => api.quizzes.previewStart.mutate({ activityId }), ...once })
  return (
    <Load query={query} whole>
      {(drawn) => <Preview key={drawn.key} drawn={drawn} again={() => query.refetch()} busy={query.isFetching} />}
    </Load>
  )
}

function Preview({ drawn, again, busy }: { drawn: Drawn; again: () => void; busy: boolean }) {
  const { activity, decimals, person, key, pages } = drawn
  useFrame({ courseId: activity.course_id, activityId: activity.id })
  const [page, setPage] = useState(1)
  const [responses, setResponses] = useState<Record<string, Response>>({})
  const preview = { activityId: activity.id, key }
  const finish = useMutation(
    trpc.quizzes.previewFinish.mutationOptions({
      onSuccess: () => goTo(firstQuestion),
      onError: (error) => {
        const wrong = drawn.questions.find((question) => `responses.${question.id}` in failure(error).fields)
        if (!wrong) return told.onError(error)
        setPage(wrong.page)
        goTo(idOf(wrong))
      },
    }),
  )
  const fill = useMutation(
    trpc.quizzes.previewFill.mutationOptions({
      ...told,
      onSuccess: (right) => {
        // An essay has no right answer, so what is written there stays.
        setResponses((now) => ({ ...now, ...right }))
        finish.reset()
      },
    }),
  )
  const errors = finish.error ? failure(finish.error).fields : {}
  const done = finish.data
  const submit = () => finish.mutate({ ...preview, responses })
  const now = <Item extends PanelItem>(item: Item): Item => {
    const question = drawn.questions.find((one) => one.id === item.id)?.question
    return question && inWords(question, responses[item.id] ?? null) ? { ...item, state: 'answered' } : item
  }
  const show = (to: number, target = firstQuestion) => {
    setPage(to)
    goTo(target)
  }

  return (
    <>
      <AttemptHeader activity={activity} here="Preview" />
      <Alert className="mb-4">This is a preview. Nothing you enter is saved, and the time limit, the password and Check are left out.</Alert>
      <div className="mb-5 flex flex-wrap gap-2">
        <Button busy={busy} onClick={again}>
          Start again
        </Button>
        {!done && (
          <>
            <Button busy={fill.isPending} onClick={() => fill.mutate(preview)}>
              Fill in right answers
            </Button>
            <Button busy={finish.isPending} onClick={submit}>
              Submit and finish
            </Button>
          </>
        )}
        <Button to={`/activities/${activity.id}`}>Close preview</Button>
      </div>

      <Beside
        panel={
          <Panel
            items={done?.panel ?? drawn.panel.map(now)}
            open={!done}
            here={done ? null : page}
            person={person}
            address={(item) => `#${idOf(item)}`}
            onPick={(item) => show(item.page, idOf(item))}
          />
        }
      >
        {done && (
          <p role="status" className="text-xl/7 font-bold">
            Marks: {points(done.earned, decimals)} / {points(done.possible, decimals)}
          </p>
        )}
        {done
          ? done.questions.map((question) => (
              <QuestionBlock key={question.id} item={question} open={false} decimals={decimals}>
                <QuestionReview review={question.review} />
              </QuestionBlock>
            ))
          : drawn.questions
              .filter((question) => question.page === page)
              .map((question) => (
                <QuestionBlock key={question.id} item={now(question)} open decimals={decimals}>
                  <QuestionInput
                    question={question.question}
                    value={responses[question.id] ?? question.response}
                    onChange={(response) => setResponses((now) => ({ ...now, [question.id]: response }))}
                    error={errors[`responses.${question.id}`]}
                  />
                </QuestionBlock>
              ))}
        {!done && (
          <div className="flex flex-wrap justify-end gap-2">
            {page > 1 && <Button onClick={() => show(page - 1)}>Previous page</Button>}
            <Button variant="primary" busy={finish.isPending} onClick={page < pages ? () => show(page + 1) : submit}>
              {page < pages ? 'Next page' : 'Submit and finish'}
            </Button>
          </div>
        )}
      </Beside>
    </>
  )
}
