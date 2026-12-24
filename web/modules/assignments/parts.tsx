import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import { commentText, type RowStatus, STATUSES } from '../../../shared/assignments.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { ActivityIcon, Badge, Button, confirm, cx, FileList, Form, Icon, Load, Markdown, PageHeader, Submit, Tabs, Textarea, Time, toast, useForm } from '../../ui/index.ts'

export type Student = NonNullable<Answer['assignments']['home']['student']>
export type CriteriaView = NonNullable<Student['preview']>
type VersionView = Pick<NonNullable<Student['sent']>, 'body' | 'files' | 'submittedAt' | 'isLate'>

/** A number in the address. Anything else is 0, which the server does not know. */
export function useNumber(name: string): number {
  const text = useParams()[name] ?? ''
  return /^\d{1,15}$/.test(text) ? Number(text) : 0
}

export const count = (number: number, one: string, more = `${one}s`): string => `${number} ${number === 1 ? one : more}`

/** For what is done with one press, where no form can show what went wrong. */
export const told = { onError: (error: unknown) => toast(failure(error).message, 'danger') }

/**
 * Asks before somebody leaves the page with changes that are not saved.
 * shortcut: the Back button inside the program does not ask, until the router of the program can hold a change of page.
 */
export function useUnsaved(dirty: boolean) {
  const navigate = useNavigate()
  useEffect(() => {
    if (!dirty) return
    const close = (event: BeforeUnloadEvent) => event.preventDefault()
    const leave = async (event: MouseEvent) => {
      const link = (event.target as Element).closest('a')
      const stays = !link || link.target === '_blank' || link.pathname === location.pathname || /\/(download|worksheet)$/.test(link.pathname)
      if (stays || event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      if (await confirm('Leave this page without saving what you changed?', 'Leave')) navigate(link.pathname + link.search)
    }
    addEventListener('beforeunload', close)
    // On its way down, before the link itself hears of it.
    addEventListener('click', leave, true)
    return () => {
      removeEventListener('beforeunload', close)
      removeEventListener('click', leave, true)
    }
  }, [dirty, navigate])
}

/** A page for staff behind an assignment: where it stands, and the pages beside it. */
export function AssignmentPage<Data>({
  activityId,
  query,
  heading,
  children,
}: {
  activityId: number
  query: UseQueryResult<Data, any>
  heading: string
  children: (data: Data) => ReactNode
}) {
  const top = useQuery(trpc.assignments.header.queryOptions({ activityId }))
  useFrame({ courseId: top.data?.course.id, activityId })
  return (
    <Load query={query} whole>
      {(data) => (
        <Load query={top} whole>
          {({ title, icon, category, course, section, links }) => (
            <>
              <PageHeader
                title={title}
                tabTitle={`${heading}: ${title}`}
                icon={<ActivityIcon icon={icon} category={category} />}
                breadcrumbs={[
                  { label: course.code, to: `/courses/${course.id}` },
                  { label: section.title, to: `/courses/${course.id}?section=${section.id}` },
                  { label: title, to: `/activities/${activityId}` },
                  { label: heading },
                ]}
              />
              <Tabs label="Activity" items={links} />
              <h2 className="mb-4 text-2xl/7 font-bold wrap-anywhere">{heading}</h2>
              <div className="space-y-4">{children(data)}</div>
            </>
          )}
        </Load>
      )}
    </Load>
  )
}

const tones = { success: 'bg-success-soft text-success', danger: 'bg-danger-soft text-danger', neutral: '' }

/** Names on the left, what they say on the right. */
export const Facts = ({ children }: { children: ReactNode }) => <dl className="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">{children}</dl>
export const Fact = ({ name, tone = 'neutral', children }: { name: string; tone?: keyof typeof tones; children: ReactNode }) => (
  <div className={cx('grid gap-1 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4', tones[tone])}>
    <dt className="font-bold">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
)

export const LateBadge = () => <Badge tone="warning">Late</Badge>

const statusTones: Partial<Record<RowStatus, 'info' | 'success'>> = { to_mark: 'info', marked: 'success' }
type State = Pick<Answer['assignments']['list']['rows'][number], 'status' | 'hasMarkOnly' | 'isLate' | 'isOverdue' | 'isLocked'>

/** The state of one student, in words. Staff learn that an unsent draft exists, never what is in it. */
export const Status = ({ of, takesWork }: { of: State; takesWork: boolean }) => (
  <>
    <Badge tone={statusTones[of.status]}>{of.status === 'not_submitted' && !takesWork ? 'Nothing to hand in' : STATUSES[of.status]}</Badge>
    {of.hasMarkOnly && <Badge tone="success">Graded</Badge>}
    {of.isLate ? <LateBadge /> : of.isOverdue && <Badge tone="danger">Overdue</Badge>}
    {of.isLocked && <Badge tone="warning">Locked</Badge>}
  </>
)

/** One sent version: when it arrived, its text and its files. */
export const Version = ({ version }: { version: VersionView }) => (
  <div className="space-y-4">
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <span>
        Received <Time value={version.submittedAt} />
      </span>
      {version.isLate && <LateBadge />}
    </p>
    {version.body && <Markdown text={version.body} className="wrap-anywhere" />}
    <FileList files={version.files} />
  </div>
)

export const pointsText = (points: number): string => count(points, 'point')

/** A rubric or marking guide to read, with what was picked in it. */
export const Criteria = ({ form }: { form: CriteriaView }) => (
  <div className="space-y-4">
    {form.description && <Markdown text={form.description} />}
    {form.criteria.map((criterion) => (
      <section key={criterion.id} className="space-y-2">
        <h3 className="font-bold wrap-anywhere">{criterion.title}</h3>
        {form.method === 'rubric' ? (
          <ul className="flex flex-wrap gap-2">
            {criterion.levels.map((level) => (
              <li
                key={level.id}
                className={cx('min-w-32 flex-1 rounded-md border p-3 text-sm wrap-anywhere', level.isPicked ? 'border-success-line bg-success-soft text-success' : 'border-line')}
              >
                {level.body}
                {level.points !== null && <span className="mt-1 block font-bold">{pointsText(level.points)}</span>}
                {level.isPicked && (
                  <span className="mt-1 flex items-center gap-1 font-bold">
                    <Icon name="check" size={16} />
                    Chosen
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <>
            {criterion.studentText && <Markdown text={criterion.studentText} />}
            {criterion.markerText && <Markdown text={criterion.markerText} className="text-muted" />}
            {criterion.maxPoints !== null && (
              <p className="font-bold">{criterion.points === null ? `Up to ${pointsText(criterion.maxPoints)}` : `${criterion.points} / ${criterion.maxPoints}`}</p>
            )}
          </>
        )}
        {criterion.comment && <p className="wrap-anywhere whitespace-pre-line">{criterion.comment}</p>}
      </section>
    ))}
  </div>
)

/** Saved files that can still be taken away. */
export function SavedFiles({ label, files, busy, onRemove }: { label: string; files: VersionView['files']; busy: boolean; onRemove: (id: number) => void }) {
  if (files.length === 0) return null
  return (
    <ul className="divide-y divide-line rounded-lg border border-line" aria-label={label}>
      {files.map(({ id, name, url }) => (
        <li key={id} className="flex items-center gap-3 px-4 py-2 text-sm">
          <a href={url} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate font-medium text-ink underline-offset-4 hover:underline">
            {name}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <Button size="sm" variant="ghost" disabled={busy} confirm={`Remove ${name}?`} aria-label={`Remove ${name}`} onClick={() => onRemove(id)}>
            Remove
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** What the student and the markers write to each other under one version. */
export function Comments({ submissionId }: { submissionId: number }) {
  const comments = useQuery(trpc.assignments.comments.queryOptions({ submissionId }))
  /** Null: nobody opened or closed it yet. */
  const [open, setOpen] = useState<boolean | null>(null)
  return (
    <Load query={comments}>
      {({ canAdd, comments }) => (
        <details open={open ?? (comments.length > 0 && comments.length < 10)} onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-accent-content">Comments ({comments.length})</summary>
          <ul className="mt-3 space-y-3">
            {comments.map((one) => (
              <li key={one.id}>
                <p className="text-sm text-muted">
                  <strong className="text-ink">{one.writer}</strong> <Time value={one.createdAt} />
                </p>
                <p className="wrap-anywhere whitespace-pre-line">{one.body}</p>
              </li>
            ))}
          </ul>
          {canAdd && <AddComment submissionId={submissionId} />}
        </details>
      )}
    </Load>
  )
}

const newComment = z.object({ body: commentText })

function AddComment({ submissionId }: { submissionId: number }) {
  const form = useForm(newComment, trpc.assignments.comment.mutationOptions(), {
    values: { body: '' },
    input: ({ body }) => ({ submissionId, body }),
    done: (): void => form.reset(),
  })
  return (
    <Form form={form} className="mt-3 space-y-2">
      <Textarea label="Add a comment" rows={2} maxLength={5000} {...form.field('body')} />
      <Submit size="sm" variant="default">
        Save comment
      </Submit>
    </Form>
  )
}
