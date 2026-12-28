import type { RecordSettings } from '../../../shared/records.ts'
import { type BoundForm, Checkbox, DateTimeField, FormSection, Input } from '../../ui/index.ts'

/** The database's part of the form for an activity. */
export default function DatabaseSettingsForm({ form: around, activityId }: { form: BoundForm; activityId: number | null }) {
  const form = around as BoundForm<RecordSettings>
  const number = { type: 'number', min: 0, max: 1000, inputClass: 'max-w-32' } as const
  return (
    <>
      <FormSection title="Entries" open>
        <div className="space-y-6">
          {activityId === null && <p>After saving you choose the fields of the entry form.</p>}
          <Checkbox label="Require approval" description="Others see an entry once a teacher or assistant approves it." {...form.field('needs_approval')} />
          {form.values.needs_approval && (
            <Checkbox
              label="Allow changes to approved entries"
              description="Without this, students can no longer change or delete their entry once it is approved. A changed entry waits for approval again."
              {...form.field('edit_approved')}
            />
          )}
          <Checkbox label="Allow comments on entries" {...form.field('allows_comments')} />
          <Input
            {...number}
            label="Entries required for completion"
            description="Used when the activity counts as done after adding entries. 0 and 1 both mean one entry."
            {...form.field('entries_to_complete')}
          />
          <Input
            {...number}
            label="Entries required before viewing"
            description="How many entries a student adds before they see the entries of others. 0 means none."
            {...form.field('entries_to_view')}
          />
          <Input {...number} label="Maximum number of entries" description="For each student. 0 means no limit." {...form.field('max_entries')} />
        </div>
      </FormSection>
      <FormSection title="Read-only period">
        <div className="space-y-6">
          <p>Between these times students can read entries but not add or change them. Leave both empty for no such period.</p>
          <DateTimeField label="Read only from" {...form.field('read_only_from')} />
          <DateTimeField label="Read only until" {...form.field('read_only_until')} />
        </div>
      </FormSection>
    </>
  )
}
