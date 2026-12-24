import { useMutation } from '@tanstack/react-query'
import { type RefObject, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { aggregates, countWords, postFields, replyFields } from '../../../shared/forums.ts'
import { trpc } from '../../app/api.ts'
import { Badge, Button, Checkbox, FileList, Form, Icon, Input, Markdown, MarkdownField, Select, Submit, Time, useForm } from '../../ui/index.ts'
import { Attachments, Author, act, By } from './parts.tsx'
import type { ThreadData } from './thread.tsx'

type Shown = Extract<ThreadData['posts'][number], { removed: false }>
type Props = { post: Shown; thread: ThreadData }

/** One message with its buttons. The thread puts it in a card. */
export function Post({ post, thread, isNew, level: Title }: Props & { isNew: boolean; level: 'h2' | 'h3' }) {
  const [doing, setDoing] = useState<'edit' | 'reply' | null>(null)
  const close = () => {
    setDoing(null)
    // The field that had the focus is gone.
    document.getElementById(`post-${post.id}`)?.focus({ preventScroll: true })
  }
  return (
    <>
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Author {...post.author}>
            <Title className="text-base font-bold wrap-anywhere text-ink">{post.heading}</Title>
            <p className="text-sm text-muted">
              <By name={post.author.name} at={post.created_at} />
              {post.edited_at && (
                <span className="block">
                  {post.editor ? `Edited by ${post.editor}` : 'Edited'} - <Time value={post.edited_at} />
                </span>
              )}
            </p>
            {post.privateTo && (
              <Badge tone="warning" className="mt-1">
                Private reply to {post.privateTo}
              </Badge>
            )}
          </Author>
        </div>
        {isNew && <Badge tone="info">New</Badge>}
      </div>

      {doing === 'edit' ? (
        <EditForm post={post} thread={thread} close={close} />
      ) : (
        <>
          <Markdown text={post.body} />
          <FileList files={post.files} className="mt-3" />
          {post.words !== null && <p className="mt-3 text-sm text-muted">{countWords(post.words, 'word')}</p>}
          <Ratings post={post} thread={thread} />
          <Buttons post={post} thread={thread} replying={doing === 'reply'} start={setDoing} />
          {doing === 'reply' && <ReplyForm post={post} thread={thread} close={close} />}
        </>
      )}
    </>
  )
}

function Buttons({ post, thread, replying, start }: Props & { replying: boolean; start: (doing: 'edit' | 'reply') => void }) {
  const remove = useMutation(trpc.forums.removePost.mutationOptions(act('Message removed.')))
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1">
      <Button size="sm" variant="ghost" to={`/discussions/${thread.id}#post-${post.id}`}>
        Permalink
      </Button>
      {post.can.update && (
        <Button size="sm" variant="ghost" onClick={() => start('edit')}>
          Edit
        </Button>
      )}
      {post.can.delete && (
        <Button size="sm" variant="ghost" busy={remove.isPending} confirm="Remove this message?" onClick={() => remove.mutate({ discussionId: thread.id, postId: post.id })}>
          Delete
        </Button>
      )}
      {post.can.reply && !replying && (
        <Button size="sm" variant="ghost" onClick={() => start('reply')}>
          Reply
        </Button>
      )}
    </div>
  )
}

function Ratings({ post, thread }: Props) {
  const rate = useMutation(trpc.forums.rate.mutationOptions(act('Rating saved.')))
  const { rating } = thread
  if (!rating || (!post.rated && !post.can.rate)) return null
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted">
      {post.rated && (
        <span>
          {aggregates[rating.aggregate]}: {post.rated.mark}
          {rating.aggregate !== 'count' && ` / ${rating.max}`} ({post.rated.count})
        </span>
      )}
      {post.can.rate && (
        <Select
          size="sm"
          selectClass="w-28"
          label={`Rate this message by ${post.author.name}`}
          hideLabel
          empty="Rate..."
          options={Array.from({ length: rating.max + 1 }, (_, i) => ({ value: rating.max - i, label: String(rating.max - i) }))}
          value={rate.isPending ? rate.variables.rating : post.ownRating}
          onChange={(rating: number | null) => rate.mutate({ discussionId: thread.id, postId: post.id, rating })}
        />
      )}
    </div>
  )
}

/** A form that opens under a button takes the focus. */
const useFocusInside = (form: RefObject<HTMLFormElement | null>) =>
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input, textarea')?.focus()
  }, [form])

function ReplyForm({ post, thread, close }: Props & { close: () => void }) {
  const navigate = useNavigate()
  const form = useForm(replyFields, trpc.forums.reply.mutationOptions(), {
    values: { body: '', privately: false },
    input: (values) => ({ ...values, discussionId: thread.id, postId: post.id }),
    // Opens the page of the thread that the new post is on.
    done: ({ id }) => {
      close()
      navigate({ hash: `#post-${id}` })
    },
    saved: 'Reply posted.',
  })
  useFocusInside(form.element)
  return (
    <Form form={form} className="mt-4 space-y-4 border-t border-line pt-4">
      <MarkdownField label="Your reply" rows={5} maxLength={20_000} required {...form.field('body')} />
      {post.can.replyPrivately && <Checkbox label="Reply privately" description={`Only ${post.author.name} and staff will see it.`} {...form.field('privately')} />}
      <div className="flex flex-wrap items-center gap-2">
        <Submit size="sm">Post to forum</Submit>
        <Button size="sm" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" variant="ghost" to={`/discussions/${thread.id}/reply?post=${post.id}`}>
          Advanced
        </Button>
      </div>
    </Form>
  )
}

function EditForm({ post, thread, close }: Props & { close: () => void }) {
  const at = { discussionId: thread.id, postId: post.id }
  const form = useForm(postFields, trpc.forums.edit.mutationOptions(), {
    values: { subject: post.heading, body: post.body, uploads: [] },
    input: (values) => ({ ...values, ...at }),
    done: close,
    saved: 'Message saved.',
  })
  const removeFile = useMutation(trpc.forums.removeFile.mutationOptions(act()))
  useFocusInside(form.element)
  return (
    <Form form={form} className="space-y-4">
      <Input label="Subject" required maxLength={post.opening ? 200 : 255} {...form.field('subject')} />
      <MarkdownField label="Message" required maxLength={20_000} {...form.field('body')} />
      {post.files.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Attached files">
          {post.files.map((file) => (
            <li key={file.id} className="flex items-center gap-3 px-4 py-2 text-sm">
              <Icon name="paper-clip" size={20} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <Button
                size="sm"
                variant="ghost"
                icon="x-mark"
                aria-label={`Remove ${file.name}`}
                confirm="Remove this file?"
                onClick={() => removeFile.mutate({ ...at, fileId: file.id })}
              />
            </li>
          ))}
        </ul>
      )}
      <Attachments files={thread.files} kept={post.files.length} field={form.field('uploads')} />
      <div className="flex gap-2">
        <Submit size="sm">Save changes</Submit>
        <Button size="sm" onClick={close}>
          Cancel
        </Button>
      </div>
    </Form>
  )
}
