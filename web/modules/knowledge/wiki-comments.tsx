import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { commentFields, maxComment } from '../../../shared/knowledge.ts'
import type { WikiPlace } from '../../../shared/knowledge-text.ts'
import { trpc } from '../../app/api.ts'
import { Avatar, Button, Card, EmptyState, Form, Load, Markdown, MarkdownField, Pagination, Submit, Time, useForm, useList } from '../../ui/index.ts'
import { act } from './act.ts'
import type { Tab } from './wiki-parts.tsx'

export function Comments({ at, wiki }: Tab) {
  const [{ page }, setList] = useList({ page: 1 })
  const query = useQuery(trpc.knowledge.wiki.comments.queryOptions({ ...at, page }, { placeholderData: keepPreviousData }))
  const remove = useMutation(trpc.knowledge.wiki.removeComment.mutationOptions(act('Comment removed.')))
  return (
    <div className="max-w-3xl space-y-4">
      <Load query={query}>
        {({ comments, total, page, perPage }) => (
          <>
            {comments.length === 0 && (
              <Card>
                <EmptyState icon="chat-bubble-left" title="No comments on this page" />
              </Card>
            )}
            {comments.map(({ id, author, body, created_at, canRemove }) => (
              <article key={id} aria-label={`Comment by ${author.name}`}>
                <Card>
                  <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <Avatar {...author} />
                    <span className="min-w-0 font-semibold wrap-anywhere text-ink">{author.name}</span>
                    <Time value={created_at} className="text-muted" />
                    {canRemove && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ms-auto"
                        aria-label={`Remove the comment by ${author.name}`}
                        confirm="Remove this comment?"
                        busy={remove.isPending && remove.variables.commentId === id}
                        onClick={() => remove.mutate({ ...at, commentId: id })}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  <Markdown text={body} />
                </Card>
              </article>
            ))}
            <Pagination page={page} perPage={perPage} total={total} />
          </>
        )}
      </Load>
      {wiki.canWrite && <NewComment at={at} onAdded={(page) => setList({ page })} />}
    </div>
  )
}

function NewComment({ at, onAdded }: { at: WikiPlace; onAdded: (page: number) => void }) {
  const form = useForm(commentFields, trpc.knowledge.wiki.comment.mutationOptions(), {
    values: { body: '' },
    input: (values) => ({ ...at, ...values }),
    saved: 'Comment added.',
    done: ({ page }) => {
      form.reset()
      onAdded(page)
    },
  })
  return (
    <Form form={form} className="space-y-4">
      <MarkdownField label="Your comment" rows={4} maxLength={maxComment} {...form.field('body')} />
      <Submit>Add comment</Submit>
    </Form>
  )
}
