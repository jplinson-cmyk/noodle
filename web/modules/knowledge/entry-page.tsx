import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { commentFields, maxComment } from '../../../shared/knowledge.ts'
import { entryUrl } from '../../../shared/knowledge-text.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { usePageTitle } from '../../app/start.ts'
import { Avatar, Button, Card, Form, Pagination, Submit, Textarea, Time, useForm, useList } from '../../ui/index.ts'
import { act } from './act.ts'
import { EntryText } from './entry.tsx'

type Data = Answer['knowledge']['glossary']['entry']
type At = { activityId: number; id: number }

/** One entry with its comments. */
export default function EntryPage() {
  const at = { activityId: useNumber('activity'), id: useNumber('entry') }
  const [{ page }, setList] = useList({ page: 1 })
  // The page of comments that was open stays until the next one is there, but never another entry.
  const query = useQuery(trpc.knowledge.glossary.entry.queryOptions({ ...at, page }, { placeholderData: (before) => (before?.entry.id === at.id ? before : undefined) }))
  return (
    <ActivityPage activityId={at.activityId} query={query}>
      {(data, { course }) => <Shown key={at.id} at={at} courseId={course.id} data={data} onAdded={(page) => setList({ page })} />}
    </ActivityPage>
  )
}

function Shown({ at, courseId, data, onAdded }: { at: At; courseId: number; data: Data; onAdded: (page: number) => void }) {
  usePageTitle(data.entry.concept)
  return (
    <div className="space-y-8">
      <Card>
        <EntryText activityId={at.activityId} courseId={courseId} entry={data.entry} format={data.format === 'faq' ? 'faq' : 'full'} alone />
        <Actions at={at} data={data} />
      </Card>
      {data.comments && <Comments at={at} comments={data.comments} onAdded={onAdded} />}
    </div>
  )
}

function Actions({ at, data: { entry, staff } }: { at: At; data: Data }) {
  const navigate = useNavigate()
  const home = `/activities/${at.activityId}`
  const approve = useMutation(
    trpc.knowledge.glossary.approve.mutationOptions(act((input: { on: boolean }) => (input.on ? 'Entry approved.' : 'Entry hidden from students until you approve it.'))),
  )
  const remove = useMutation(trpc.knowledge.glossary.remove.mutationOptions(act('Entry deleted.')))
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {staff && (
        <Button busy={approve.isPending} onClick={() => approve.mutate({ ...at, on: !entry.isApproved })}>
          {entry.isApproved ? 'Undo approval' : 'Approve'}
        </Button>
      )}
      {entry.canChange && (
        <>
          <Button to={`${entryUrl(at.activityId, at.id)}/edit`}>Edit</Button>
          <Button variant="danger" confirm="Delete this entry?" busy={remove.isPending} onClick={() => remove.mutate(at, { onSuccess: () => navigate(home) })}>
            Delete
          </Button>
        </>
      )}
      <Button variant="ghost" to={home}>
        Back to the glossary
      </Button>
    </div>
  )
}

function Comments({ at, comments, onAdded }: { at: At; comments: NonNullable<Data['comments']>; onAdded: (page: number) => void }) {
  const remove = useMutation(trpc.knowledge.glossary.removeComment.mutationOptions(act('Comment deleted.')))
  return (
    <section aria-labelledby="comments">
      <h2 id="comments" className="mb-4 text-2xl/7 font-bold">
        Comments ({comments.total})
      </h2>
      <ul className="space-y-3">
        {comments.rows.map(({ id, author, body, created_at, canDelete }) => (
          <li key={id} className="flex gap-3">
            <Avatar {...author} />
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-medium wrap-anywhere text-ink">{author.name}</span> <Time value={created_at} className="text-muted" />
              </p>
              <p className="wrap-anywhere whitespace-pre-line">{body}</p>
            </div>
            {canDelete && (
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label={`Delete the comment by ${author.name}`}
                confirm="Delete this comment?"
                busy={remove.isPending && remove.variables.commentId === id}
                onClick={() => remove.mutate({ ...at, commentId: id })}
              />
            )}
          </li>
        ))}
      </ul>
      <Pagination page={comments.page} perPage={comments.perPage} total={comments.total} />
      {comments.canAdd && <NewComment at={at} onAdded={onAdded} />}
    </section>
  )
}

function NewComment({ at, onAdded }: { at: At; onAdded: (page: number) => void }) {
  const form = useForm(commentFields, trpc.knowledge.glossary.comment.mutationOptions(), {
    values: { body: '' },
    input: (values) => ({ ...at, ...values }),
    saved: 'Comment added.',
    done: ({ page }) => {
      form.reset()
      onAdded(page)
    },
  })
  return (
    <Form form={form} className="mt-6 space-y-3">
      <Textarea label="Add a comment" rows={3} maxLength={maxComment} {...form.field('body')} />
      <Submit>Save comment</Submit>
    </Form>
  )
}
