import type { FeedbackSettings } from '../../../shared/feedback.ts'
import { type BoundForm, Checkbox, FormSection, Input, MarkdownField, Select } from '../../ui/index.ts'

const names = { true: 'Anonymous: nobody sees who answered', false: 'Names are recorded and shown with the answers' }

/** The survey's part of the form for an activity. */
export default function FeedbackSettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<FeedbackSettings>
  const promise = form.field('is_anonymous')
  return (
    <>
      <FormSection title="Questions and answers" open>
        <div className="space-y-6">
          <Select label="Record user names" options={names} {...promise} value={String(promise.value)} onChange={(chosen: string) => promise.onChange?.(chosen === 'true')} />
          <Checkbox label="Allow multiple submissions" description="People can answer as often as they like. Each time counts as a new response." {...form.field('allows_many')} />
          <Checkbox label="Notify teachers of each submission" {...form.field('notifies_staff')} />
          <Checkbox label="Number questions automatically" {...form.field('numbers_questions')} />
        </div>
      </FormSection>

      <FormSection title="After submission">
        <div className="space-y-6">
          <Checkbox label="Show the analysis page" description="People who have answered can see the results of everyone together." {...form.field('shows_analysis')} />
          <MarkdownField label="Completion message" rows={4} maxLength={10_000} {...form.field('completion_message')} />
          <Input
            type="url"
            label="Link for the Continue button"
            description="Leave blank to go back to the course."
            placeholder="https://"
            maxLength={2048}
            {...form.field('next_url')}
          />
        </div>
      </FormSection>
    </>
  )
}
