import { type BookSettings, numberings } from '../../../shared/resources.ts'
import { type BoundForm, Checkbox, FormSection, Select } from '../../ui/index.ts'

export default function BookSettingsForm({ form: around, activityId }: { form: BoundForm; activityId: number | null }) {
  const form = around as BoundForm<BookSettings>
  return (
    <FormSection title="Appearance" open>
      <div className="space-y-6">
        <Select label="Chapter formatting" options={numberings} {...form.field('numbering')} />
        <Checkbox label="Custom titles" description="Chapter titles appear only in the table of contents. Write your own headings in the text." {...form.field('custom_titles')} />
        {activityId === null && <p className="text-sm text-muted">You add the chapters after saving.</p>}
      </div>
    </FormSection>
  )
}
