import { type GlossarySettings, glossaryFormats, mostOnPage } from '../../../shared/knowledge.ts'
import { type BoundForm, Checkbox, FormSection, Input, Select } from '../../ui/index.ts'

/** The glossary's part of the form for an activity. */
export default function GlossarySettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<GlossarySettings>
  return (
    <>
      <FormSection title="Entries" open>
        <div className="space-y-6">
          <Checkbox
            label="Approve entries by default"
            description="Off: an entry from a student stays hidden from the others until a teacher approves it."
            {...form.field('approves_by_default')}
          />
          <Checkbox label="Always allow editing" description="Off: students can change an entry for 30 minutes after they add it." {...form.field('always_editable')} />
          <Checkbox label="Allow the same concept more than once" {...form.field('allows_duplicates')} />
          <Checkbox label="Allow comments on entries" {...form.field('allows_comments')} />
          <Checkbox label="Mark new entries for linking" description="New entries start with linking switched on." {...form.field('auto_links')} />
        </div>
      </FormSection>
      <FormSection title="Appearance">
        <div className="space-y-6">
          <Select label="Display format" options={glossaryFormats} {...form.field('display_format')} />
          <Input type="number" min={1} max={mostOnPage} inputClass="max-w-40" label="Entries on a page" {...form.field('per_page')} />
          <Checkbox label="Show the alphabet" {...form.field('shows_alphabet')} />
          <Checkbox label="Show the link to all entries" {...form.field('shows_all')} />
          <Checkbox label="Show the Special link" description="For entries that start with a number or a sign." {...form.field('shows_special')} />
          <Checkbox label="Allow the print view" description="Teachers can always use it." {...form.field('allows_print')} />
        </div>
      </FormSection>
    </>
  )
}
