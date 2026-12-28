import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { commentSchema } from '../../../shared/records.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useHashTarget, useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Avatar, Button, Card, EmptyState, Form, Markdown, Submit, Textarea, Time, useForm } from '../../ui/index.ts'
import { EntryCard } from './entry.tsx'
import { act, Toolbar } from './parts.tsx'

type Data = Answer['records']['single']

/** One entry alone: the one in the address, or else the newest. */
export default function SingleView() {
  const activityId = useNumber('activity')
  const inAddress = useNumber('entry')
  const id = useParams().entry === undefined ? null : inAddress
  const single = useQuery(trpc.records.single.queryOptions({ activityId, id }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={single} heading="Single view">
      {(data) => (
        <div className="space-y-6">
          <Toolbar activityId={activityId} single page={data} />
          <OneEntry activityId={activityId} data={data} />
        </div>
      )}
    </ActivityPage>
  )
}

function OneEntry({ activityId, data }: { activityId: number; data: Data }) {
  useHashTarget()
  const navigate = useNavigate()
  const { entry, older, newer } = data
  if (!entry) {
    return (
      <Card>
        <EmptyState icon="circle-stack" title="No entries yet" />
      </Card>
    )
  }
  const at = `/activities/${activityId}/database/entries`
  return (
    <>
      {(older || newer) && (
        <nav aria-label="Entries" className="flex justify-between gap-3">
          {older && (
            <Button icon="chevron-left" to={`${at}/${older}`}>
              Older entry
            </Button>
          )}
          {newer && (
            <Button iconEnd="chevron-right" className="ms-auto" to={`${at}/${newer}`}>
              Newer entry
            </Button>
          )}
        </nav>
      )}
      <EntryCard activityId={activityId} page={data} entry={entry} single onRemoved={() => navigate(`/activities/${activityId}`)} />
      {data.allowsComments && <Comments key={entry.id} activityId={activityId} entryId={entry.id} data={data} />}
    </>
  )
}

function Comments({ activityId, entryId, data: { comments, canComment } }: { activityId: number; entryId: number; data: Data }) {
  const remove = useMutation(trpc.records.removeComment.mutationOptions(act('Comment deleted.')))
  return (
    <section id="comments" aria-labelledby="comments-heading" className="scroll-mt-20 space-y-4">
      <h2 id="comments-heading" className="text-2xl/7 font-bold">
        Comments ({comments.length})
      </h2>
      {comments.map(({ id, author, body, created_at, canDelete }) => (
        <Card key={id}>
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Avatar {...author} size={30} />
            <span className="min-w-0 font-semibold wrap-anywhere text-ink">{author.name}</span>
            <Time value={created_at} className="text-sm text-muted" />
            {canDelete && (
              <Button
                size="sm"
                variant="ghost"
                className="ms-auto"
                aria-label={`Delete the comment of ${author.name}`}
                confirm="Delete this comment?"
                busy={remove.isPending && remove.variables.commentId === id}
                onClick={() => remove.mutate({ activityId, id: entryId, commentId: id })}
              >
                Delete
              </Button>
            )}
          </div>
          <Markdown text={body} />
        </Card>
      ))}
      {canComment && <NewComment activityId={activityId} entryId={entryId} />}
    </section>
  )
}

function NewComment({ activityId, entryId }: { activityId: number; entryId: number }) {
  const form = useForm(commentSchema, trpc.records.comment.mutationOptions(), {
    values: { body: '' },
    input: (values) => ({ activityId, id: entryId, ...values }),
    saved: 'Comment added.',
    done() {
      form.reset()
    },
  })
  return (
    <Form form={form} className="space-y-3">
      <Textarea label="Add a comment" rows={3} maxLength={5000} {...form.field('body')} />
      <Submit>Save comment</Submit>
    </Form>
  )
}
