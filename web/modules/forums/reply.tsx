import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router'
import { replyFields } from '../../../shared/forums.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Checkbox, Form, FormSection, Input, Load, Markdown, MarkdownField, Submit, useForm } from '../../ui/index.ts'
import { Allowance, Attachments, Author, By } from './parts.tsx'

export default function Reply() {
  const discussionId = useNumber('discussion')
  const [params] = useSearchParams()
  const postId = Number(params.get('post')) || null
  const form = useQuery(trpc.forums.replyForm.queryOptions({ discussionId, postId }))
  return (
    <Load query={form} whole>
      {({ activityId, title }) => (
        <ActivityPage activityId={activityId} query={form} heading={title}>
          {(data) => <ReplyForm key={data.answered.id} discussionId={discussionId} data={data} />}
        </ActivityPage>
      )}
    </Load>
  )
}

function ReplyForm({ discussionId, data }: { discussionId: number; data: Answer['forums']['replyForm'] }) {
  const { answered } = data
  const navigate = useNavigate()
  const form = useForm(replyFields, trpc.forums.reply.mutationOptions(), {
    values: { subject: data.subject, body: '', uploads: [], subscribe: data.subscribe, privately: false, mail_now: false },
    input: (values) => ({ ...values, discussionId, postId: answered.id }),
    done: ({ id }) => navigate(`/discussions/${discussionId}#post-${id}`),
    saved: 'Reply posted.',
  })
  return (
    <>
      <Allowance allowance={data.allowance} />
      <article className="mb-6 rounded-md border border-line bg-surface p-4" aria-label="The message you answer">
        <Author {...answered.author}>
          <p className="font-bold wrap-anywhere text-ink">{answered.heading}</p>
          <p className="text-sm text-muted">
            <By name={answered.author.name} at={answered.created_at} />
          </p>
        </Author>
        <Markdown text={answered.body} className="mt-3" />
      </article>

      <Form form={form} className="">
        <FormSection title="Your reply" open>
          <div className="space-y-6">
            <Input label="Subject" required maxLength={255} {...form.field('subject')} />
            <MarkdownField label="Message" required maxLength={20_000} {...form.field('body')} />
            <Attachments files={data.files} field={form.field('uploads')} />
            {data.canChoose && <Checkbox label="Send me notifications of new posts in this discussion" {...form.field('subscribe')} />}
            {data.canBePrivate && <Checkbox label="Reply privately" description={`Only ${answered.author.name} and staff will see it.`} {...form.field('privately')} />}
            {data.staff && <Checkbox label="Send forum post notifications with no editing-time delay" {...form.field('mail_now')} />}
          </div>
        </FormSection>
        <div className="mt-6 flex flex-wrap gap-2">
          <Submit>Post to forum</Submit>
          <Button to={`/discussions/${discussionId}`}>Cancel</Button>
        </div>
      </Form>
    </>
  )
}
