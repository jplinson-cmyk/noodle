import { useQuery } from '@tanstack/react-query'
import {
  aggregates,
  attachmentSizeLabels,
  blockDayLabels,
  type ForumSettings,
  forumKinds,
  gradeTypes,
  lockDayLabels,
  raters,
  subscriptionModes,
  trackingModes,
} from '../../../shared/forums.ts'
import { trpc } from '../../app/api.ts'
import { type BoundForm, Checkbox, DateTimeField, FormSection, Input, Load, Select } from '../../ui/index.ts'

const largestFirst = Object.entries(attachmentSizeLabels)
  .reverse()
  .map(([value, label]) => ({ value, label }))
const blockDays = { 0: 'Do not block', ...blockDayLabels }

/** The forum's part of the form for an activity. */
export default function ForumSettingsForm({ form: around, courseId }: { form: BoundForm; courseId: number }) {
  const form = around as BoundForm<ForumSettings>
  const number = { type: 'number', inputClass: 'max-w-40' } as const
  const choice = { selectClass: 'max-w-md' }
  return (
    <>
      <FormSection title="Forum" open>
        <div className="space-y-6">
          <Select label="Forum type" options={forumKinds} {...choice} {...form.field('type')} />
          <Checkbox
            label="Students can start discussions"
            description="Turn this off to let only staff start them. A standard forum for general use then becomes an announcements board: students do not reply there, and everyone in the course is told about each new announcement."
            {...form.field('students_can_start')}
          />
        </div>
      </FormSection>

      <FormSection title="Attachments and word count">
        <div className="space-y-6">
          <Select label="Maximum attachment size" options={largestFirst} {...choice} {...form.field('max_attachment_kb')} />
          <Input {...number} min={0} max={100} label="Maximum number of attachments" description="0 means no files can be attached" {...form.field('max_attachments')} />
          <Checkbox label="Display word count" {...form.field('show_word_count')} />
        </div>
      </FormSection>

      <FormSection title="Subscription and tracking">
        <div className="space-y-6">
          <Select label="Subscription mode" options={subscriptionModes} {...choice} {...form.field('subscription_mode')} />
          <Select label="Read tracking" options={trackingModes} {...choice} {...form.field('read_tracking')} />
        </div>
      </FormSection>

      <FormSection title="Discussion locking">
        <Select label="Lock discussions after a time with no posts" empty="Do not lock discussions" options={lockDayLabels} {...choice} {...form.field('lock_after_days')} />
      </FormSection>

      <FormSection title="Post threshold for blocking">
        <div className="space-y-6">
          <Select label="Time period for blocking" options={blockDays} {...choice} {...form.field('block_period_days')} />
          <Input {...number} min={0} max={1000} label="Posts allowed in that time" description="0 means no limit. Staff are never blocked." {...form.field('block_threshold')} />
          <Input {...number} min={0} max={1000} label="Warn after this many posts" description="0 means no warning" {...form.field('warn_threshold')} />
        </div>
      </FormSection>

      <FormSection title="Whole forum grading">
        <div className="space-y-6">
          <Select label="Grade type" description="One mark covers everything a student posts here." options={gradeTypes} {...choice} {...form.field('grade_type')} />
          {form.values.grade_type === 'value' && (
            <>
              <Input {...number} min={1} max={1000} label="Maximum grade" {...form.field('grade_max')} />
              <Input {...number} min={0} step={0.01} label="Grade to pass" {...form.field('pass_points')} />
            </>
          )}
          {form.values.grade_type === 'scale' && <Scales form={form} courseId={courseId} />}
        </div>
      </FormSection>

      <FormSection title="Ratings">
        <div className="space-y-6">
          <Select label="Who can rate posts" options={raters} {...choice} {...form.field('rating_roles')} />
          <Select label="Aggregate type" options={aggregates} {...choice} {...form.field('rating_aggregate')} />
          <Input {...number} min={1} max={100} label="Maximum rating" {...form.field('rating_max')} />
          <DateTimeField label="Only rate posts made from" {...form.field('rating_from')} />
          <DateTimeField label="Only rate posts made until" {...form.field('rating_to')} />
        </div>
      </FormSection>

      <FormSection title="Posts needed to finish">
        <div className="space-y-6">
          <p className="text-muted">Used when students finish this forum by posting. 0 means that kind of post is not asked for. With all three at 0, one post is enough.</p>
          <Input {...number} min={0} max={1000} label="Discussions or replies" {...form.field('completion_posts')} />
          <Input {...number} min={0} max={1000} label="Discussions" {...form.field('completion_discussions')} />
          <Input {...number} min={0} max={1000} label="Replies" {...form.field('completion_replies')} />
        </div>
      </FormSection>
    </>
  )
}

function Scales({ form, courseId }: { form: BoundForm<ForumSettings>; courseId: number }) {
  const scales = useQuery(trpc.forums.scales.queryOptions({ courseId }))
  return (
    <Load query={scales}>
      {(list) => (
        <Select label="Scale" empty="Choose a scale" options={list.map(({ id, name }) => ({ value: id, label: name }))} selectClass="max-w-md" {...form.field('scale_id')} />
      )}
    </Load>
  )
}
