import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { z } from 'zod'
import { given, showPercent } from '../../../shared/lesson.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, api, queryClient, trpc } from '../../app/api.ts'
import {
  Alert,
  Button,
  Card,
  CheckboxGroup,
  ErrorText,
  FieldGroup,
  Form,
  Input,
  Markdown,
  Progress,
  RadioGroup,
  Select,
  Submit,
  Textarea,
  TextLink,
  useForm,
} from '../../ui/index.ts'
import { Prose } from '../content/parts.tsx'
import { count } from './parts.tsx'

type View = NonNullable<Answer['lesson']['current']>
type Page = NonNullable<View['page']>
type Result = NonNullable<Answer['lesson']['answer']['result']>
type Step = { view: View; result?: unknown }
type At = { activityId: number; attemptId: number }

/** Going through a lesson. */
export default function PlayLesson() {
  const activityId = useNumber('activity')
  // Every step says where the lesson stands now. Asked again by itself, a lesson that is finished would go from the screen.
  const current = useQuery(trpc.lesson.current.queryOptions({ activityId }, { staleTime: 'static', gcTime: 0 }))
  if (current.data === null) return <Navigate to={`/activities/${activityId}`} replace />
  return (
    <ActivityPage activityId={activityId} query={current} heading={current.data?.preview ? 'Preview' : null}>
      {(view, { course }) => view && <Playing activityId={activityId} courseId={course.id} view={view} again={() => current.refetch()} />}
    </ActivityPage>
  )
}

function Playing({ activityId, courseId, view, again }: { activityId: number; courseId: number; view: View; again: () => Promise<unknown> }) {
  const at = { activityId, attemptId: view.attemptId }
  /** The question that was just answered, with what the lesson says about it. */
  const [answered, setAnswered] = useState<{ page: Page; result: Result } | null>(null)
  /** Another number is another page, also when the same one comes back. */
  const [steps, setSteps] = useState(0)

  const show = (to: { page: Page; result: Result } | null) => {
    setAnswered(to)
    setSteps((now) => now + 1)
  }
  const arrive = ({ view }: Step) => {
    queryClient.setQueryData(trpc.lesson.current.queryKey({ activityId }), view)
    show(null)
  }
  const { mutate, isPending, error } = useMutation({ mutationFn: (step: () => Promise<Step>) => step(), onSuccess: arrive })
  const go = { busy: isPending, disabled: isPending }
  const end = () => mutate(() => api.lesson.end.mutate(at))
  const { page, menu, media, score } = view
  const ended = view.finished && !answered

  return (
    <div className="space-y-6">
      {view.secondsLeft !== null && <Clock seconds={view.secondsLeft} onEnd={end} />}
      <div className="flex flex-col gap-6 md:flex-row">
        {menu.length > 0 && (
          <nav aria-label="Lesson menu" className="md:w-56 md:shrink-0">
            <ul className="space-y-1">
              {menu.map(({ id, title }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={id === page?.id && !answered ? 'page' : undefined}
                    disabled={isPending}
                    onClick={() => mutate(() => api.lesson.open.mutate({ ...at, pageId: id }))}
                    className="w-full rounded-sm px-3 py-2 text-start text-accent-content wrap-anywhere hover:underline aria-[current]:bg-accent-soft aria-[current]:font-bold"
                  >
                    {title}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="min-w-0 flex-1 space-y-6">
          {score && !view.finished && (
            <p className="text-sm text-muted">
              You have earned {score.earned} of {score.possible} points so far.
            </p>
          )}
          {media && !ended && <Media key={media.id} media={media} />}
          <ErrorText>{error?.message}</ErrorText>

          {answered ? (
            <Card className="space-y-4">
              <Top steps={steps}>{answered.page.title}</Top>
              <Markdown text={answered.page.body} />
              <Feedback {...answered} />
              <div className="flex flex-wrap gap-2">
                {answered.result.retry && (
                  <Button variant="primary" {...go} onClick={() => mutate(() => api.lesson.retry.mutate({ ...at, pageId: answered.page.id }))}>
                    Try this question again
                  </Button>
                )}
                {/* At the end the attempt stays open for as long as somebody can still try again. */}
                <Button variant={answered.result.retry ? 'default' : 'primary'} {...go} onClick={() => (page || view.finished ? show(null) : end())}>
                  {answered.result.retry ? 'Go on' : 'Continue'}
                </Button>
              </div>
            </Card>
          ) : page ? (
            <Card className="space-y-6">
              <Top steps={steps}>{page.title}</Top>
              {/* Not under a question, where a link could give the answer away. */}
              {page.type === 'content' ? <Prose courseId={courseId} text={page.body ?? ''} /> : <Markdown text={page.body} />}
              {page.type === 'content' ? (
                <div className="flex flex-wrap gap-2">
                  {page.choices.map(({ id, text }, i) => (
                    <Button
                      key={id}
                      variant={i === 0 ? 'primary' : 'default'}
                      className="shrink wrap-anywhere"
                      {...go}
                      onClick={() => mutate(() => api.lesson.press.mutate({ ...at, pageId: page.id, button: id }))}
                    >
                      {text}
                    </Button>
                  ))}
                </div>
              ) : page.noTries ? (
                <>
                  <Alert>You have used every try for this question.</Alert>
                  <Button variant="primary" {...go} onClick={() => mutate(() => api.lesson.skip.mutate({ ...at, pageId: page.id }))}>
                    Continue
                  </Button>
                </>
              ) : (
                <Question
                  key={steps}
                  at={at}
                  page={page}
                  done={({ view, result }) => {
                    arrive({ view })
                    if (result) setAnswered({ page, result })
                  }}
                />
              )}
            </Card>
          ) : (
            view.finished && <End activityId={activityId} courseId={courseId} view={view} steps={steps} again={() => again().then(() => show(null))} />
          )}

          {view.progress !== null && <Progress value={view.progress} label="Lesson progress" />}
        </div>
      </div>
    </div>
  )
}

/** The title of what is on the screen now. After a step the focus goes there, so that a keyboard and a screen reader go on from the right place. */
function Top({ steps, children }: { steps: number; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (steps === 0) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
  }, [steps])
  return (
    <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-2xl/7 font-bold wrap-anywhere outline-none">
      {children}
    </h2>
  )
}

function Clock({ seconds, onEnd }: { seconds: number; onEnd: () => void }) {
  const [left, setLeft] = useState(seconds)
  const atEnd = useRef(onEnd)
  atEnd.current = onEnd
  // The server says it again after every step, so a clock that ran wrong is put right.
  useEffect(() => {
    const end = Date.now() + seconds * 1000
    const tick = () => {
      const now = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      setLeft(now)
      if (now > 0) return
      clearInterval(timer)
      atEnd.current()
    }
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [seconds])
  return (
    <p role="timer" className="font-medium tabular-nums">
      Time left: {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </p>
  )
}

/** It stands beside the pages and not in them, so a sound plays on from page to page. */
function Media({ media: { name, url, kind } }: { media: NonNullable<View['media']> }) {
  // Not loaded before somebody wants it.
  const [wanted, setWanted] = useState(false)
  return (
    <details onToggle={() => setWanted(true)}>
      <summary className="cursor-pointer text-accent-content wrap-anywhere">Media: {name}</summary>
      <div className="mt-3">
        {!wanted ? null : kind === 'image' ? (
          <img src={url} alt={name} className="max-h-[80vh] max-w-full rounded-md" />
        ) : kind === 'video' ? (
          // biome-ignore lint/a11y/useMediaCaption: the teacher's file is all there is
          <video src={`${url}/play`} controls preload="metadata" aria-label={name} className="max-h-[80vh] w-full rounded-md bg-black" />
        ) : kind === 'audio' ? (
          // biome-ignore lint/a11y/useMediaCaption: the teacher's file is all there is
          <audio src={`${url}/play`} controls preload="metadata" aria-label={name} className="w-full" />
        ) : kind === 'pdf' ? (
          <iframe src={url} title={name} className="h-[80vh] w-full rounded-md border border-line bg-surface" />
        ) : (
          <TextLink href={`${url}/download`} className="underline wrap-anywhere">
            Download {name}
          </TextLink>
        )}
      </div>
    </details>
  )
}

const Feedback = ({ page, result: { is_correct, feedback, texts } }: { page: Page; result: Result }) => (
  <>
    <div>
      <p className="text-sm font-medium text-muted">Your answer</p>
      {texts.map((text) => (
        <p key={text} className="wrap-anywhere whitespace-pre-line">
          {text}
        </p>
      ))}
    </div>
    {(is_correct !== null || feedback || page.type === 'essay') && (
      <div role="status" className="space-y-3">
        {is_correct !== null && (
          <Alert role="none" tone={is_correct ? 'success' : 'danger'}>
            {is_correct ? 'That is right.' : 'That is not right.'}
          </Alert>
        )}
        {feedback ? <Markdown text={feedback} /> : page.type === 'essay' && <p>Your answer is saved. A teacher will read it.</p>}
      </div>
    )}
  </>
)

const response = z.object({ response: given.nullable() })

function Question({ at, page, done }: { at: At; page: Page; done: (step: { view: View; result: Result | null }) => void }) {
  const { id, type, choices, several, options } = page
  const form = useForm(response, trpc.lesson.answer.mutationOptions(), {
    values: { response: type === 'matching' ? {} : several ? [] : '' },
    input: ({ response }) => ({ ...at, pageId: id, given: response }),
    done,
  })
  const field = form.field('response')
  const list = choices.map(({ id, text }) => ({ value: id, label: text }))
  return (
    <Form form={form}>
      {type === 'matching' ? (
        <FieldGroup label="Your answer" hideLabel error={field.error}>
          {choices.map(({ id, text }) => (
            <Select key={id} label={text} empty="Choose..." options={options.map((label, value) => ({ value, label }))} selectClass="max-w-md" {...form.field(`response.${id}`)} />
          ))}
        </FieldGroup>
      ) : type === 'essay' ? (
        <Textarea label="Your answer" hideLabel rows={10} maxLength={50_000} {...field} />
      ) : list.length === 0 ? (
        <Input label="Your answer" hideLabel maxLength={500} autoComplete="off" inputMode={type === 'numeric' ? 'decimal' : undefined} inputClass="max-w-md" {...field} />
      ) : several ? (
        <CheckboxGroup label="Choose every right answer." options={list} {...field} value={field.value as string[]} />
      ) : (
        <RadioGroup label="Your answer" hideLabel options={list} {...field} />
      )}
      <Submit className="self-start">Submit</Submit>
    </Form>
  )
}

function End({ activityId, courseId, view, steps, again }: { activityId: number; courseId: number; view: View; steps: number; again: () => void }) {
  const { score, next } = view
  const navigate = useNavigate()
  const start = useMutation(trpc.lesson.start.mutationOptions({ onSuccess: again }))
  return (
    <Card className="space-y-4">
      <Top steps={steps}>{view.outOfTime ? 'Your time is over' : 'You have reached the end of the lesson'}</Top>
      {!score ? (
        <p>Your score is not released yet.</p>
      ) : score.waiting > 0 ? (
        <p>Your score comes when a teacher has read your {score.waiting === 1 ? 'essay' : count(score.waiting, 'essay')}.</p>
      ) : (
        score.percent !== null && (
          <>
            <p>
              You earned {score.earned} of {score.possible} points.
            </p>
            <p className="text-xl/6 font-bold">Score: {showPercent(score.percent)}</p>
          </>
        )
      )}
      <div className="flex flex-wrap gap-2">
        {next && (
          <Button variant="primary" to={`/activities/${next.id}`} className="shrink wrap-anywhere">
            Go on to {next.title}
          </Button>
        )}
        <Button variant={next ? 'default' : 'primary'} to={`/courses/${courseId}`}>
          Back to the course
        </Button>
        {view.mayLookBack && <Button to={`/activities/${activityId}/lesson/attempts/${view.attemptId}`}>Look back at your answers</Button>}
        {view.mayStartAgain && (
          <Button busy={start.isPending} onClick={() => (view.needsPassword ? navigate(`/activities/${activityId}`) : start.mutate({ activityId }))}>
            Take the lesson again
          </Button>
        )}
      </div>
      <ErrorText>{start.error?.message}</ErrorText>
    </Card>
  )
}
