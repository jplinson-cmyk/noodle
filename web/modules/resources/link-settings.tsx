import { type LinkSettings, linkDisplays } from '../../../shared/resources.ts'
import { type BoundForm, FormSection, Input, Select } from '../../ui/index.ts'

export default function LinkSettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<LinkSettings>
  return (
    <>
      <FormSection title="Address" open>
        <Input type="url" label="External URL" placeholder="https://" maxLength={2048} required {...form.field('url')} />
      </FormSection>
      <FormSection title="Appearance">
        <Select label="Display" description="Many websites do not allow embedding. YouTube videos do." options={linkDisplays} {...form.field('display')} />
      </FormSection>
    </>
  )
}
