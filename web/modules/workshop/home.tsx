import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { type Phase, phaseLabels, phases, strictnessLabels, type Task } from '../../../shared/workshop.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Badge, Button, Card, cx, Form, Icon, type IconName, Load, Markdown, Select, Submit, TextLink, toast, useForm } from '../../ui/index.ts'
import { Work } from './parts.tsx'
import { Report } from './report.tsx'

type Home = Answer['workshop']['home']

/** What stands on the page of the activity. */
export default function WorkshopHome({ activityId }: { activityId: number }) {
  const query = useQuery(trpc.workshop.home.queryOptions({ activityId }))
  return (
    <Load query={query}>
      {(home) => (
        <div className="space-y-6">
          <Planner activityId={activityId} home={home} />
          {home.phase === 'setup' && !home.staff && <Alert>The workshop is being set up. Please wait until it moves to the next phase.</Alert>}
          <Part title="Conclusion" text={home.conclusion} />
          {home.marks && <Marks marks={home.marks} />}
          <Part title="Instructions for submission" text={home.submission_instructions} />
          <Part title="Instructions for assessment" text={home.assessment_instructions} />
          {home.examples && <Examples activityId={activityId} staff={home.staff} examples={home.examples} />}
          {home.strictness !== null && <Calculate activityId={activityId} strictness={home.strictness} />}
          {home.staff && home.phase !== 'setup' && <Report activityId={activityId} />}
          {home.own && <Own activityId={activityId} phase={home.phase} own={home.own} />}
          {home.published.length > 0 && (
            <Section title="Published submissions">
              <Rows>
                {home.published.map((one) => (
                  <li key={one.id} className="px-4 py-3">
                    <TextLink to={`/activities/${activityId}/workshop/submissions/${one.id}`} className="font-medium wrap-anywhere">
                      {one.title}
                    </TextLink>
                    <span className="block text-sm text-muted">by {one.author}</span>
                  </li>
                ))}
              </Rows>
            </Section>
          )}
        </div>
      )}
    </Load>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card className="space-y-3">
    <h2 className="text-lg font-bold text-ink">{title}</h2>
    {children}
  </Card>
)
const Part = ({ title, text }: { title: string; text: string | null }) =>
  text && (
    <Section title={title}>
      <Markdown text={text} />
    </Section>
  )
const Rows = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-line rounded-md border border-line">{children}</ul>
const row = 'flex flex-wrap items-center gap-3 px-4 py-3'

// ---- The five phases beside each other, the current one marked, each with its tasks

const states: Record<Task['state'], { icon: IconName; colour: string; word: string }> = {
  done: { icon: 'check-circle', colour: 'text-success', word: 'Done: ' },
  todo: { icon: 'clock', colour: 'text-muted', word: 'To do: ' },
  missed: { icon: 'x-circle', colour: 'text-danger', word: 'Not done: ' },
  info: { icon: 'information-circle', colour: 'text-info', word: '' },
}
const effects: Record<Phase, string> = {
  setup: 'Students cannot hand in or assess work while you set up.',
  submission: 'Students can hand in their work.',
  assessment: 'Students can assess the work allocated to them, and can no longer change their own.',
  evaluation: 'Students can no longer change their assessments. You can calculate and correct the grades.',
  closed: 'The final grades go to the gradebook and students see them.',
}

function Planner({ activityId, home: { phase, runsAll, tasks } }: { activityId: number; home: Home }) {
  const change = useMutation(trpc.workshop.changePhase.mutationOptions({ onSuccess: (_, { to }) => toast(`Current phase: ${phaseLabels[to]}`, 'success') }))
  return (
    <section aria-labelledby="current-phase" className="@container space-y-3">
      <h2 id="current-phase" className="text-xl font-bold text-ink" aria-live="polite">
        {phaseLabels[phase]}
      </h2>
      {change.error && (
        <Alert tone="danger" role="alert">
          {change.error.message}
        </Alert>
      )}
      <ol className="grid gap-3 @3xl:grid-cols-5" aria-label="Workshop phases">
        {phases.map((step, index) => {
          const current = step === phase
          const to = current ? phases[index + 1] : step
          const words = current ? 'Switch to the next phase' : 'Switch to this phase'
          return (
            <li
              key={step}
              aria-current={current ? 'step' : undefined}
              className={cx('flex min-w-0 flex-col gap-3 rounded-md border p-3 text-sm', current ? 'border-accent bg-surface ring-1 ring-accent' : 'border-line bg-sunk')}
            >
              <div>
                <h3 className="text-base font-bold text-ink">{phaseLabels[step]}</h3>
                {current && (
                  <Badge tone="info" className="mt-1">
                    Current phase
                  </Badge>
                )}
              </div>
              {tasks[step].length > 0 && (
                <ul className="space-y-2">
                  {tasks[step].map((task) => (
                    <Line key={task.label} task={task} />
                  ))}
                </ul>
              )}
              {runsAll && to && (
                <Button
                  size="sm"
                  variant={current ? 'primary' : 'default'}
                  className="mt-auto shrink"
                  busy={change.isPending && change.variables.to === to}
                  confirm={`Switch to: ${phaseLabels[to]}? ${effects[to]}${phase === 'closed' ? ' Grades are hidden from students again.' : ''}`}
                  aria-label={`${words}: ${phaseLabels[to]}`}
                  onClick={() => change.mutate({ activityId, to })}
                >
                  {words}
                </Button>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function Line({ task: { label, state, detail, url } }: { task: Task }) {
  const { icon, colour, word } = states[state]
  return (
    <li className="flex gap-2">
      <Icon name={icon} size={16} className={cx('mt-0.5 shrink-0', colour)} />
      <div className="min-w-0 wrap-anywhere">
        <span className="sr-only">{word}</span>
        {url ? <TextLink to={url}>{label}</TextLink> : label}
        {detail && <span className="block text-muted">{detail}</span>}
      </div>
    </li>
  )
}

// ---- For staff

const strictness = z.object({ strictness: z.number() })

const Calculate = ({ activityId, strictness: now }: { activityId: number; strictness: number }) => {
  const form = useForm(strictness, trpc.workshop.calculate.mutationOptions(), {
    values: { strictness: now },
    input: (values) => ({ activityId, ...values }),
    saved: 'Grades calculated.',
  })
  return (
    <Card>
      <Form form={form} className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-lg font-bold text-ink">Grading evaluation</h2>
          <p className="text-sm text-muted">
            Each submission gets the average of its assessments. Each assessment is compared with the best one, the one nearest to that average. An assessment that was not done
            counts as 0.
          </p>
        </div>
        <Select
          className="w-52"
          label="Comparison of assessments"
          options={Object.entries(strictnessLabels).map(([value, label]) => ({ value: Number(value), label }))}
          {...form.field('strictness')}
        />
        <Submit>Re-calculate grades</Submit>
      </Form>
    </Card>
  )
}

function Examples({ activityId, staff, examples: { canEdit, list } }: { activityId: number; staff: boolean; examples: NonNullable<Home['examples']> }) {
  const at = `/activities/${activityId}/workshop`
  return (
    <Section title="Example submissions">
      {list.length > 0 && (
        <Rows>
          {list.map(({ id, title, done, open }) => {
            const assess = staff || !done ? 'Assess' : 'Compare'
            return (
              <li key={id} className={row}>
                {staff ? (
                  <TextLink to={`${at}/submissions/${id}`} className="min-w-0 flex-1 basis-48 font-medium wrap-anywhere">
                    {title}
                  </TextLink>
                ) : (
                  <span className="min-w-0 flex-1 basis-48 font-medium wrap-anywhere text-ink">{title}</span>
                )}
                {staff ? (
                  <Badge tone={done ? 'success' : 'warning'}>{done ? 'Reference ready' : 'Needs a reference assessment'}</Badge>
                ) : (
                  <Badge tone={done ? 'success' : 'neutral'}>{done ? 'Assessed' : 'Not assessed yet'}</Badge>
                )}
                {open && (
                  <Button size="sm" to={`${at}/submissions/${id}/assess`} aria-label={staff ? `Reference assessment for ${title}` : `${assess}: ${title}`}>
                    {assess}
                  </Button>
                )}
                {canEdit && <Button size="sm" variant="ghost" icon="pencil" to={`${at}/examples/${id}`} aria-label={`Edit ${title}`} />}
              </li>
            )
          })}
        </Rows>
      )}
      {canEdit && (
        <Button icon="plus" to={`${at}/examples/new`}>
          Add example submission
        </Button>
      )}
    </Section>
  )
}

// ---- For students

const Marks = ({ marks }: { marks: NonNullable<Home['marks']> }) => (
  <Section title="Your grades">
    {marks.map((mark) => (
      <div key={mark.label} className="space-y-3">
        <p>
          <span className="font-semibold">{mark.label}:</span> {mark.points} of {mark.max}
        </p>
        {mark.feedback && <Markdown text={mark.feedback} />}
      </div>
    ))}
    {marks.length === 0 && <p className="text-muted">You have no grades for this workshop.</p>}
  </Section>
)

function Own({ activityId, phase, own: { work, canChange, canSubmit, toAssess } }: { activityId: number; phase: Phase; own: NonNullable<Home['own']> }) {
  const at = `/activities/${activityId}/workshop`
  return (
    <>
      {toAssess.length > 0 ? (
        <Section title={phase === 'assessment' ? 'Assigned submissions to assess' : 'Your assessments'}>
          <Rows>
            {toAssess.map(({ id, title, author, done }) => (
              <li key={id} className={row}>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="font-medium wrap-anywhere text-ink">{title}</p>
                  <p className="text-sm text-muted">{author === null ? 'Your own work' : `by ${author}`}</p>
                </div>
                <Badge tone={done ? 'success' : 'neutral'}>{done ? 'Assessed' : 'Not assessed yet'}</Badge>
                {(phase === 'assessment' || done) && (
                  <Button size="sm" variant={done ? 'default' : 'primary'} to={`${at}/submissions/${id}/assess`} aria-label={`${done ? 'Open' : 'Assess'}: ${title}`}>
                    {done ? 'Open' : 'Assess'}
                  </Button>
                )}
              </li>
            ))}
          </Rows>
        </Section>
      ) : (
        phase === 'assessment' && <Alert>No submission has been allocated to you yet.</Alert>
      )}

      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-ink">Your submission</h2>
        {work ? (
          <>
            <Work work={work} />
            {(canChange || phase === 'closed') && (
              <div className="flex flex-wrap gap-2">
                {canChange && (
                  <Button variant="primary" to={`${at}/submit`}>
                    Edit submission
                  </Button>
                )}
                {phase === 'closed' && <Button to={`${at}/submissions/${work.id}`}>See the assessments of your work</Button>}
              </div>
            )}
          </>
        ) : (
          <>
            <p className="text-muted">You have not handed in your work.</p>
            {canSubmit && (
              <Button variant="primary" to={`${at}/submit`}>
                Add submission
              </Button>
            )}
          </>
        )}
      </Card>
    </>
  )
}
