import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { QuestionType } from '../../../shared/questions.ts'
import { type OpenAnswer, type Shown, stateLabel } from '../../../shared/quizzes.ts'
import { useNumber } from '../../app/address.ts'
import { queryClient, trpc } from '../../app/api.ts'
import { failure, told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Alert, Button, LinkButton, Load, Loading, Markdown } from '../../ui/index.ts'
import { useParam } from '../questions/parts.tsx'
import { QuestionInput } from '../questions/question-input.tsx'
import { QuestionReview } from '../questions/question-review.tsx'
import { AttemptHeader, Beside, Clock, Ended, EssayFiles, Feedback, firstQuestion, goTo, idOf, NotSaved, notSaved, Panel, QuestionBlock, Stuck, useEnd } from './attempt-parts.tsx'
import { inWords, type Keeper } from './keeper.ts'
import { type AttemptView, useKeeper } from './use-keeper.ts'

type OpenAttempt = Extract<AttemptView, { where: 'open' }>

/** Answering a quiz. Every answer saves as it is given. */
export default function AttemptPage() {
  const id = useNumber('attempt')
  const query = useQuery(trpc.quizzes.attempt.queryOptions({ id, page: useParam('page') || null }, { placeholderData: keepPreviousData }))
  const keeper = useKeeper(id)
  const end = useEnd(id, keeper)
  const navigate = useNavigate()
  // While the next page is on its way the old one stands there, and the time it came is that of the clock.
  const since = useRef(0)
  if (!query.isPlaceholderData) since.current = query.dataUpdatedAt

  const summaryOnly = query.data?.where === 'summary'
  useEffect(() => {
    if (summaryOnly) navigate(`/attempts/${id}/summary`, { replace: true })
  }, [summaryOnly, id, navigate])

  if (end.over) return <Ended over={end.over} keeper={keeper} />
  return (
    <Load query={query} whole>
      {(attempt) =>
        attempt.where === 'over' ? (
          <Ended over={attempt} keeper={keeper} />
        ) : attempt.where === 'summary' ? (
          <Loading />
        ) : (
          <Attempt attempt={attempt} keeper={keeper} arriving={query.isPlaceholderData} locked={query.isPlaceholderData || end.ending}>
            <Clock clock={attempt.clock} since={since.current} onSoon={end.onSoon} onEnd={end.onEnd} />
          </Attempt>
        )
      }
    </Load>
  )
}

function Attempt({ attempt, keeper, arriving, locked, children: clock }: { attempt: OpenAttempt; keeper: Keeper; arriving: boolean; locked: boolean; children: ReactNode }) {
  const { id, activity, page, pages, panel, questions, sequential, decimals, person, show } = attempt
  useFrame({ courseId: activity.course_id, activityId: activity.id })
  const navigate = useNavigate()
  const next = useMutation(trpc.quizzes.next.mutationOptions(told))
  const [leaving, setLeaving] = useState(false)
  useFocusOnPage(arriving ? null : page)

  /** Saves everything first. all: also what the site refused has to be put right, because there is no way back or this is the end. */
  const leave = async (all: boolean, go: () => unknown) => {
    setLeaving(true)
    const saved = await keeper.flush()
    if (saved || (!all && !keeper.stuck)) await go()
    else {
      const here = questions.find((question) => keeper.unsaved.some(([one, kept]) => one === question.id && kept.refused))
      goTo(here ? idOf(here) : notSaved)
    }
    setLeaving(false)
  }
  const open = (to: number, hash = '') => leave(false, () => navigate({ search: `?page=${to}`, hash }))
  const forward = () => (sequential ? leave(true, () => next.mutateAsync({ id, from: page }).catch(() => {})) : open(page + 1))
  const finish = () => leave(true, () => navigate(`/attempts/${id}/summary`))

  const isHere = (one: number) => questions.some((question) => question.id === one)
  // What was refused on this page is told at the question itself, as long as that can still change.
  const elsewhere = keeper.unsaved.filter(([one, { refused }]) => refused && (refused.why === 'over' || !isHere(one)))

  return (
    <>
      <AttemptHeader activity={activity} here={`Attempt ${attempt.number}`} />
      <Stuck keeper={keeper} />
      <NotSaved answers={elsewhere} keeper={keeper} />
      <Beside
        panel={
          <Panel
            items={panel}
            open
            here={page}
            person={person}
            before={clock}
            address={(item) => (item.page === page || !sequential ? `?page=${item.page}#${idOf(item)}` : null)}
            onPick={(item) => (item.page === page ? goTo(idOf(item)) : open(item.page, idOf(item)))}
          >
            <LinkButton onClick={finish}>Finish attempt ...</LinkButton>
          </Panel>
        }
      >
        {questions.map((answer) => (
          <OpenQuestion key={answer.id} attemptId={id} answer={answer} decimals={decimals} show={show} keeper={keeper} locked={locked} />
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {keeper.unsaved.length === 0 ? 'Answers save as you go' : keeper.stuck || keeper.unsaved.every(([, { refused }]) => refused) ? 'Not saved yet' : 'Saving...'}
          </p>
          <div className="ms-auto flex flex-wrap gap-2">
            {page > 1 && !sequential && (
              <Button disabled={leaving || arriving} onClick={() => open(page - 1)}>
                Previous page
              </Button>
            )}
            <Button variant="primary" busy={leaving || arriving} onClick={page < pages ? forward : finish}>
              {page < pages ? 'Next page' : 'Finish attempt ...'}
            </Button>
          </div>
        </div>
      </Beside>
    </>
  )
}

/** Another page starts at its first question, or at the one that was asked for. page: null while it is on its way. */
function useFocusOnPage(page: number | null) {
  const { hash, key } = useLocation()
  const before = useRef<number>(null)
  // key: the same question can be asked for twice.
  useEffect(() => {
    if (page === null) return
    if (hash) goTo(hash.slice(1))
    else if (before.current !== null && before.current !== page) goTo(firstQuestion)
    before.current = page
  }, [page, hash, key])
}

/** Milliseconds after the last letter. What is chosen goes at once. */
const waits: Partial<Record<QuestionType, number>> = { short_answer: 500, numeric: 500, cloze: 500, essay: 750 }

function OpenQuestion({
  attemptId,
  answer,
  decimals,
  show,
  keeper,
  locked,
}: {
  attemptId: number
  answer: OpenAnswer
  decimals: number
  show: Shown
  keeper: Keeper
  locked: boolean
}) {
  const { question, review, hint, checked, canCheck, triesLeft } = answer
  const on = { id: attemptId, answerId: answer.id }
  const focus = () => goTo(idOf(answer))
  const [checking, setChecking] = useState(false)
  const flag = useMutation(trpc.quizzes.flag.mutationOptions(told))
  const tryAgain = useMutation(trpc.quizzes.tryAgain.mutationOptions({ onSuccess: focus, ...told }))
  const check = useMutation(
    trpc.quizzes.check.mutationOptions({
      // The button goes away, and the focus with it.
      onSuccess: focus,
      onError: () => queryClient.invalidateQueries(trpc.quizzes.attempt.pathFilter()),
    }),
  )
  const checkNow = async () => {
    setChecking(true)
    const stamp = await keeper.settle(answer)
    if (stamp !== null) await check.mutateAsync({ ...on, stamp }).catch(() => {})
    setChecking(false)
  }

  const kept = keeper.now(answer)
  const response = kept ? kept.response : answer.response
  const change = (value: typeof response) => {
    check.reset()
    keeper.change(answer, value, waits[question.type])
  }
  const wrong = check.error && failure(check.error)
  const error = kept?.refused?.why === 'wrong' ? kept.refused.message : wrong ? (Object.values(wrong.fields)[0] ?? wrong.message) : undefined

  return (
    <QuestionBlock item={answer} open decimals={decimals} words={triesLeft === null ? undefined : `Tries left: ${triesLeft}`} onFlag={(flagged) => flag.mutate({ ...on, flagged })}>
      {review ? (
        <>
          <QuestionReview review={review} />
          {!Object.values({ ...show, attempt: false, overall: false }).some(Boolean) && question.type !== 'description' && (
            <p className="mt-3 text-sm text-muted">Your answer is checked and can no longer change. The result does not show during the attempt.</p>
          )}
        </>
      ) : (
        <>
          <QuestionInput
            question={question}
            value={response}
            onChange={change}
            locked={locked || checking || hint !== null}
            error={error}
            files={
              <EssayFiles
                attemptId={attemptId}
                answerId={answer.id}
                question={question}
                files={answer.response?.files ?? []}
                onLink={question.format?.startsWith('editor') ? (link) => change({ text: [response?.text ?? question.template, link].filter(Boolean).join('\n\n') }) : undefined}
              />
            }
          />
          {kept?.refused?.why === 'elsewhere' && (
            <Alert tone="warning" role="alert" className="mt-4">
              <p className="font-semibold">This answer was changed in another window. Which one do you want to keep?</p>
              <p className="mt-2 whitespace-pre-wrap">The other one: {inWords(question, answer.response) || '(empty)'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => keeper.insist(answer.id, answer.stamp)}>
                  Keep the answer above
                </Button>
                <Button size="sm" onClick={() => keeper.forget(answer.id)}>
                  Use the other one
                </Button>
              </div>
            </Alert>
          )}
          {checked && !kept?.unsaved && (
            <div role="status" className="mt-3 space-y-2">
              {show.correct ? (
                <p className="font-semibold">{stateLabel(answer.state, true)}</p>
              ) : (
                <p>This answer is checked. You can still change it. The result does not show during the attempt.</p>
              )}
              <Feedback texts={checked.feedback} />
            </div>
          )}
          {hint && (
            <div role="status" className="mt-4 space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
              <p className="font-semibold">That is not right yet.</p>
              {[...hint.feedback, hint.text].filter(Boolean).map((text) => (
                <Markdown key={text} text={text} />
              ))}
              {hint.right !== null && <p>Right so far: {hint.right}</p>}
              <p>Tries left: {hint.triesLeft}</p>
              <Button busy={tryAgain.isPending} disabled={locked} onClick={() => tryAgain.mutate(on)}>
                Try again
              </Button>
            </div>
          )}
          {canCheck && (
            <Button className="mt-4" busy={checking} disabled={locked} aria-label={`Check question ${answer.number}`} onClick={checkNow}>
              Check
            </Button>
          )}
        </>
      )}
    </QuestionBlock>
  )
}
