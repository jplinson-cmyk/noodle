import { useMutation } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { sizeLabel } from '../../../shared/files.ts'
import { type AnswerFile, filesText, maxFiles, type Question } from '../../../shared/questions.ts'
import { type Over, type PanelItem, points, type QuestionState, stateLabel } from '../../../shared/quizzes.ts'
import { type Answer, api, trpc } from '../../app/api.ts'
import { useCourse } from '../../app/course.tsx'
import { failure } from '../../app/failure.ts'
import { Alert, Avatar, Button, cx, FileField, Icon, type IconName, LinkButton, Loading, Markdown, PageHeader, TextLink, Time } from '../../ui/index.ts'
import type { Keeper } from './keeper.ts'

type Summary = Extract<Answer['quizzes']['summary'], { where: 'open' }>
type Person = Summary['person']

/** One question of an attempt, wherever it is shown: its number, its state and its marks on the left. */
type Shown = PanelItem & { max_points: number; points: number | null }

export const idOf = (item: { id: number }): string => `question-${item.id}`

/** Focus and view go to a question, or to the first one. */
export function goTo(id: string): void {
  // After the frame of the program has put the focus on the title of a new page.
  requestAnimationFrame(() => {
    const target = document.getElementById(id)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView()
  })
}
export const firstQuestion = 'questions'

export function AttemptHeader({ activity, here, children }: { activity: { id: number; title: string; course_id: number }; here: string; children?: ReactNode }) {
  const course = useCourse(activity.course_id).data
  return (
    <PageHeader
      title={activity.title}
      tabTitle={`${here}: ${activity.title}`}
      breadcrumbs={[{ label: course?.code ?? '', to: `/courses/${activity.course_id}` }, { label: activity.title, to: `/activities/${activity.id}` }, { label: here }]}
    >
      {children}
    </PageHeader>
  )
}

/** The questions, with "Quiz navigation" beside them, or above them where the window is narrow. */
export const Beside = ({ panel, children }: { panel: ReactNode; children: ReactNode }) => (
  <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
    {panel}
    <div id={firstQuestion} tabIndex={-1} className="min-w-0 scroll-mt-32 space-y-5 outline-none">
      {children}
    </div>
  </div>
)

const looks: Partial<Record<QuestionState, [string, IconName?]>> = {
  hint: ['border-warning-line bg-warning-soft text-warning', 'arrow-path'],
  needs_marking: ['border-line-strong bg-neutral-soft'],
  answered: ['border-line-strong bg-neutral-soft'],
  correct: ['border-success-line bg-success-soft text-success', 'check'],
  partial: ['border-warning-line bg-warning-soft text-warning', 'minus'],
  incorrect: ['border-danger-line bg-danger-soft text-danger', 'x-mark'],
}
export const stateIcon = (state: QuestionState | null): IconName | undefined => (state === null ? undefined : looks[state]?.[1])

/**
 * "Quiz navigation": one button for each question. It stays in view while the page scrolls, and folds up where the window is narrow.
 * here: the page that is shown. address: null for a question that cannot be reached. onPick: opens it without loading the program again.
 */
export function Panel({
  items,
  open,
  here,
  person,
  address,
  onPick,
  before,
  children,
}: {
  items: PanelItem[]
  /** The attempt can still change. */
  open: boolean
  here: number | null
  person: Person
  address: (item: PanelItem) => string | null
  onPick?: (item: PanelItem) => void
  before?: ReactNode
  children?: ReactNode
}) {
  const [wide] = useState(() => matchMedia('(min-width: 75rem)').matches)
  return (
    <aside
      aria-label="Quiz navigation"
      className="sticky top-[calc(var(--topbar)+0.5rem)] z-10 self-start rounded-md border border-line bg-surface p-3 xl:order-last xl:max-h-[calc(100dvh-var(--topbar)-7rem)] xl:overflow-y-auto xl:p-4"
    >
      {before}
      <details open={wide}>
        <summary>
          <h2 className="inline font-bold">Quiz navigation</h2>
        </summary>
        <div className="mt-3 max-xl:max-h-[50dvh] max-xl:overflow-y-auto">
          {person && (
            <div className="mb-3 flex items-center gap-2">
              <Avatar {...person} />
              <span className="min-w-0 wrap-anywhere">{person.name}</span>
            </div>
          )}
          {inSections(items).map((section) => (
            <div key={section[0]?.id}>
              {section[0]?.heading && <p className="mt-3 mb-1 text-sm font-semibold wrap-anywhere">{section[0].heading}</p>}
              {/* The room around it is for the ring of the question that is shown. */}
              <ol className="mb-2 grid grid-cols-[repeat(auto-fill,2.25rem)] gap-1.5 p-0.5">
                {section.map((item) => (
                  <li key={item.id}>
                    <PanelButton item={item} open={open} here={item.page === here} address={address(item)} onPick={onPick} />
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {children}
        </div>
      </details>
    </aside>
  )
}

/** A heading starts a new section. */
function inSections(items: PanelItem[]): PanelItem[][] {
  const sections: PanelItem[][] = []
  for (const item of items) {
    if (item.heading || sections.length === 0) sections.push([])
    sections.at(-1)?.push(item)
  }
  return sections
}

function PanelButton({ item, open, here, address, onPick }: { item: PanelItem; open: boolean; here: boolean; address: string | null; onPick?: (item: PanelItem) => void }) {
  const [look, icon] = looks[item.state] ?? ['border-line-strong']
  const words = stateLabel(item.state, open)
  const isQuestion = item.state !== 'information'
  const className = cx(
    'relative flex h-10 w-9 flex-col items-center justify-center overflow-hidden rounded-sm border text-sm font-semibold no-underline',
    look,
    here && 'ring-2 ring-ink',
    address !== null && look === 'border-line-strong' && 'hover:bg-sunk-strong',
  )
  const inside = (
    <>
      {item.flagged && <span aria-hidden="true" className="absolute end-0 top-0 border-e-[0.7rem] border-b-[0.7rem] border-e-danger-strong border-b-transparent" />}
      {isQuestion && <span className="sr-only">Question </span>}
      <span aria-hidden={!isQuestion}>{item.number}</span>
      {icon && <Icon name={icon} size={16} className="size-3" />}
      <span className="sr-only">
        {isQuestion && ', '}
        {words}
        {item.flagged && ', Flagged'}
        {here && ', this page'}
      </span>
    </>
  )
  if (address === null) {
    return (
      <span title={words} aria-current={here || undefined} className={className}>
        {inside}
      </span>
    )
  }
  return (
    <a
      href={address}
      title={words}
      aria-current={here || undefined}
      className={className}
      onClick={(event) => {
        if (!onPick || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        onPick(item)
      }}
    >
      {inside}
    </a>
  )
}

/** Facts on the left, the question on a tinted ground on the right. onFlag: students can put a flag on it. */
export function QuestionBlock({
  item,
  open,
  decimals,
  words = stateLabel(item.state, open),
  onFlag,
  children,
}: {
  item: Shown
  open: boolean
  decimals: number
  words?: string
  onFlag?: (flagged: boolean) => void
  children: ReactNode
}) {
  const isQuestion = item.state !== 'information'
  return (
    <>
      {item.heading && <h2 className="pt-2 text-2xl/8 font-bold wrap-anywhere">{item.heading}</h2>}
      <section
        id={idOf(item)}
        tabIndex={-1}
        aria-labelledby={`heading-${item.id}`}
        className="grid scroll-mt-32 gap-3 outline-none md:grid-cols-[9rem_minmax(0,1fr)] xl:scroll-mt-20"
      >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 self-start rounded-md border border-line bg-sunk p-3 text-sm md:flex-col">
          <h3 id={`heading-${item.id}`} className="text-base font-bold">
            {isQuestion ? `Question ${item.number}` : 'Information'}
          </h3>
          {isQuestion && (
            <>
              <p role="status">{words}</p>
              {item.max_points > 0 && (
                <p>
                  {item.points === null
                    ? `Marked out of ${points(item.max_points, decimals)}`
                    : `Mark ${points(item.points, decimals)} out of ${points(item.max_points, decimals)}`}
                </p>
              )}
              {onFlag ? (
                <LinkButton aria-pressed={item.flagged} className="inline-flex items-center gap-1" onClick={() => onFlag(!item.flagged)}>
                  <Icon name="flag" size={16} className={item.flagged ? 'text-danger-strong' : 'opacity-60'} />
                  {item.flagged ? 'Remove flag' : 'Flag question'}
                </LinkButton>
              ) : (
                item.flagged && <Flagged />
              )}
            </>
          )}
        </div>
        <Ground>{children}</Ground>
      </section>
    </>
  )
}

/** The tinted ground a question stands on. */
export const Ground = ({ children }: { children: ReactNode }) => (
  <div
    className="min-w-0 rounded-md border border-accent/20 bg-accent-soft p-4 text-ink"
    // Links to the files of an essay are downloads, no pages of the program, so the text around them must not hear of the click.
    onClickCapture={(event) => (event.target as Element).closest('a[href^="/quiz-files/"]') && event.stopPropagation()}
  >
    {children}
  </div>
)

/** What the author wrote about an answer. */
export const Feedback = ({ texts }: { texts: string[] }) =>
  texts.map((text) => <Markdown key={text} className="rounded-md border border-warning-line bg-warning-soft px-4 py-3" text={text} />)

export const Flagged = ({ className }: { className?: string }) => (
  <span className={cx('inline-flex items-center gap-1 text-sm', className)}>
    <Icon name="flag" size={16} className="text-danger-strong" />
    Flagged
  </span>
)

type ClockFacts = Summary['clock']

/** Time left, or the date the attempt ends. since: when the site said so. onSoon: in the last seconds. onEnd: at zero, once. */
export function Clock({ clock, since, onSoon, onEnd }: { clock: ClockFacts; since: number; onSoon: () => void; onEnd: () => void }) {
  const { endsAt, secondsLeft } = clock
  if (secondsLeft !== null) return <Countdown end={since + secondsLeft * 1000} onSoon={onSoon} onEnd={onEnd} />
  if (!endsAt) return null
  return (
    <p className="mb-2 text-sm text-muted">
      Ends <Time value={endsAt} />
    </p>
  )
}

function Countdown({ end, onSoon, onEnd }: { end: number; onSoon: () => void; onEnd: () => void }) {
  const leftNow = () => Math.max(0, Math.ceil((end - Date.now()) / 1000))
  const [left, setLeft] = useState(leftNow)
  const act = useRef({ onSoon, onEnd })
  act.current = { onSoon, onEnd }

  useEffect(() => {
    const tick = () => {
      const now = leftNow()
      setLeft(now)
      if (now > 0 && now <= 3) act.current.onSoon()
      if (now > 0) return
      clearInterval(clock)
      act.current.onEnd()
    }
    const clock = setInterval(tick, 1000)
    tick()
    return () => clearInterval(clock)
  }, [end])

  const two = (number: number) => String(number).padStart(2, '0')
  const warning = left === 0 ? 'Time is up.' : left <= 60 ? 'Less than 1 minute left.' : left <= 300 ? 'Less than 5 minutes left.' : ''
  return (
    <div className={cx('mb-2 rounded-md border px-3 py-2', left <= 60 ? 'border-danger-line bg-danger-soft text-danger' : 'border-line text-ink')}>
      <p>
        Time left
        <span role="timer" className="ms-1 font-bold tabular-nums">
          {Math.floor(left / 3600)}:{two(Math.floor(left / 60) % 60)}:{two(left % 60)}
        </span>
      </p>
      {/* It changes only at 5 minutes, 1 minute and 0, so it is spoken three times, not every second. */}
      <p role="alert" className="text-sm font-medium">
        {warning}
      </p>
    </div>
  )
}

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

/** The end of an attempt: what the countdown does at zero, and where the student goes when the site says it is over. */
export function useEnd(attemptId: number, keeper: Keeper) {
  const navigate = useNavigate()
  const [over, setOver] = useState<Over | null>(null)
  const timeUp = useMutation({
    async mutationFn() {
      // The fields lock first, so that nobody types a letter that comes too late.
      await wait(50)
      await Promise.race([keeper.flush(), wait(3000)])
      return api.quizzes.timeUp.mutate({ id: attemptId })
    },
    // Without a connection it goes on asking. The site itself hands in what it has.
    retry: (_, error) => [0, 429].includes(failure(error).status) || failure(error).status >= 500,
    retryDelay: 5000,
    onSuccess: (now) => {
      if (now.where === 'over') setOver(now)
      if (now.where === 'summary') navigate(`/attempts/${attemptId}/summary`, { replace: true })
    },
  })
  return {
    over,
    setOver,
    /** The answers are on their way for the last time. */
    ending: timeUp.isPending,
    onSoon: () => void keeper.flush(),
    onEnd: () => timeUp.mutate(),
  }
}

/** Leaves the attempt, but not before the student has seen which answers did not arrive. */
export function Ended({ over, keeper }: { over: Over; keeper: Keeper }) {
  const navigate = useNavigate()
  const lost = keeper.unsaved
  const arrived = lost.length === 0
  const leave = () => navigate(over.to, { replace: true, state: { quizStatus: over.message } })
  useEffect(() => {
    if (arrived) leave()
  }, [arrived])
  if (arrived) return <Loading />
  return (
    <div className="space-y-4">
      <PageHeader title="This attempt has ended" />
      <p>{over.message}</p>
      <NotSaved answers={lost} keeper={keeper} />
      <Button
        variant="primary"
        onClick={() => {
          for (const [id] of lost) keeper.forget(id)
          leave()
        }}
      >
        Continue
      </Button>
    </div>
  )
}

/** Answers that the site did not take, so that they can be read and copied. */
export function NotSaved({ answers, keeper }: { answers: Keeper['unsaved']; keeper: Keeper }) {
  if (answers.length === 0) return null
  return (
    <Alert tone="danger" role="alert" id={notSaved} tabIndex={-1} className="mb-4">
      <p className="font-semibold">{answers.length === 1 ? 'This answer is not saved:' : 'These answers are not saved:'}</p>
      <dl className="mt-2 space-y-2">
        {answers.map(([id, { name, words, refused }]) => (
          <div key={id}>
            <dt className="font-medium">
              {name}
              {refused && `. ${refused.message}`}
            </dt>
            <dd className="whitespace-pre-wrap">{words || '(empty)'}</dd>
            <dd>
              <Button size="xs" confirm="Discard this answer? You cannot get it back." aria-label={`Discard ${name}`} onClick={() => keeper.forget(id)}>
                Discard
              </Button>
            </dd>
          </div>
        ))}
      </dl>
    </Alert>
  )
}
export const notSaved = 'not-saved'

/** The site does not answer. */
export const Stuck = ({ keeper }: { keeper: Keeper }) =>
  keeper.stuck &&
  keeper.unsaved.length > 0 && (
    <Alert tone="danger" role="alert" id={notSaved} tabIndex={-1} className="mb-4">
      <p className="font-semibold">There is no connection. Your last answers are not saved yet.</p>
      <p>You can go on. Leave this page open: your answers are kept in this browser and are saved as soon as the connection is back.</p>
    </Alert>
  )

/** What the page before this one had to say, such as "Your answers were submitted." */
export function StatusFromBefore() {
  const { quizStatus } = (useLocation().state ?? {}) as { quizStatus?: string }
  return quizStatus ? (
    <Alert className="mb-4" dismissible>
      {quizStatus}
    </Alert>
  ) : null
}

/** The files of an essay. They are saved at once, apart from the text. onLink: puts a link to one into the text, where the question allows it. */
export function EssayFiles({
  attemptId,
  answerId,
  question,
  files,
  onLink,
}: {
  attemptId: number
  answerId: number
  question: Question
  files: AnswerFile[]
  onLink?: (link: string) => void
}) {
  const answer = { id: attemptId, answerId }
  const add = useMutation(trpc.quizzes.addFiles.mutationOptions())
  const remove = useMutation(trpc.quizzes.removeFile.mutationOptions())
  const wrong = add.error && failure(add.error)
  const left = maxFiles(question) - files.length
  return (
    <div className="space-y-3">
      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface" aria-label="Your files">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
              <Icon name="paper-clip" size={20} className="text-muted" />
              <TextLink href={`/quiz-files/${file.id}`} className="min-w-0 flex-1 basis-40 wrap-anywhere">
                {file.name}
              </TextLink>
              <span className="text-muted">{sizeLabel(file.size)}</span>
              {onLink && (
                <LinkButton aria-label={`Put ${file.name} in the text`} onClick={() => onLink(linkTo(file))}>
                  Put in the text
                </LinkButton>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label={`Remove ${file.name}`}
                confirm="Remove this file from your answer?"
                busy={remove.isPending}
                onClick={() => remove.mutate({ ...answer, fileId: file.id })}
              />
            </li>
          ))}
        </ul>
      )}
      {left > 0 && (
        <FileField
          multiple
          max={left}
          label="Add files"
          description={filesText(question)}
          accept={question.file_types?.length ? question.file_types.map((type) => `.${type}`).join() : undefined}
          maxMb={question.max_file_mb ?? undefined}
          value={[]}
          error={wrong ? (wrong.fields.uploads ?? Object.values(wrong.fields)[0] ?? wrong.message) : undefined}
          disabled={add.isPending}
          onChange={(uploads: string[]) => add.mutate({ ...answer, uploads })}
        />
      )}
      {left <= 0 && <p className="text-sm text-muted">{filesText(question)}</p>}
      {remove.error && <Alert tone="danger">{failure(remove.error).message}</Alert>}
    </div>
  )
}

const linkTo = ({ id, name }: AnswerFile): string => `${/\.(jpe?g|png|gif|webp)$/i.test(name) ? '!' : ''}[${name.replace(/[[\]\\]/g, '\\$&')}](/quiz-files/${id})`
