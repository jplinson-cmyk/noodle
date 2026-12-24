import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { discussionFields } from '../../../shared/forums.ts'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Button, Checkbox, DateTimeField, Form, FormSection, Input, MarkdownField, Select, Submit, useForm } from '../../ui/index.ts'
import { Allowance, Attachments } from './parts.tsx'

export default function CreateDiscussion() {
  const activityId = useNumber('activity')
  const form = useQuery(trpc.forums.startForm.queryOptions({ activityId }))
  return (
    <ActivityPage activityId={activityId} query={form} heading={form.data?.announcement ? 'Add an announcement' : 'Add discussion topic'}>
      {(data) => <CreateForm activityId={activityId} data={data} />}
    </ActivityPage>
  )
}

function CreateForm({ activityId, data }: { activityId: number; data: Answer['forums']['startForm'] }) {
  const { staff, groups, announcement } = data
  const navigate = useNavigate()
  const form = useForm(discussionFields, trpc.forums.start.mutationOptions(), {
    values: {
      title: '',
      body: '',
      uploads: [],
      // A student has no choice of everyone, so the first group is what the field shows.
      group_id: staff ? null : (groups[0]?.id ?? null),
      subscribe: data.subscribe,
      is_pinned: false,
      mail_now: false,
      display_from: null,
      display_until: null,
    },
    input: (values) => ({ ...values, activityId }),
    done: ({ id }) => navigate(`/discussions/${id}`),
  })
  return (
    <>
      <Allowance allowance={data.allowance} />
      <Form form={form} className="">
        <FormSection title="Your new topic" open>
          <div className="space-y-6">
            <Input label="Subject" required maxLength={200} {...form.field('title')} />
            <MarkdownField label="Message" required maxLength={20_000} {...form.field('body')} />
            <Attachments files={data.files} field={form.field('uploads')} />
            {groups.length > 0 && (
              <Select
                label="Group"
                selectClass="max-w-md"
                empty={staff ? 'All participants' : undefined}
                options={groups.map(({ id, name }) => ({ value: id, label: name }))}
                {...form.field('group_id')}
              />
            )}
            {data.canChoose && <Checkbox label="Send me notifications of new posts in this discussion" {...form.field('subscribe')} />}
            {staff && <Checkbox label="Pinned" {...form.field('is_pinned')} />}
            {staff && !announcement && <Checkbox label="Send forum post notifications with no editing-time delay" {...form.field('mail_now')} />}
          </div>
        </FormSection>
        {staff && (
          <FormSection title="Display period">
            <div className="space-y-6">
              <DateTimeField label="Display start" {...form.field('display_from')} />
              <DateTimeField label="Display end" {...form.field('display_until')} />
              <p className="text-muted">Outside these dates only staff see the discussion.</p>
            </div>
          </FormSection>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <Submit>Post to forum</Submit>
          <Button to={`/activities/${activityId}`}>Cancel</Button>
        </div>
      </Form>
    </>
  )
}
