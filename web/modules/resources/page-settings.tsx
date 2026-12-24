import type { PageSettings } from '../../../shared/resources.ts'
import { type BoundForm, Checkbox, FormSection, MarkdownField } from '../../ui/index.ts'
import { ImageFields } from './image-fields.tsx'

export default function PageSettingsForm({ form: around }: { form: BoundForm }) {
  const form = around as BoundForm<PageSettings>
  return (
    <>
      <FormSection title="Content" open>
        <div className="space-y-6">
          <MarkdownField label="Page content" rows={14} {...form.field('body')} />
          <ImageFields form={around} />
        </div>
      </FormSection>
      <FormSection title="Appearance">
        <div className="space-y-3">
          <Checkbox label="Display page name" {...form.field('show_title')} />
          <Checkbox label="Display page description" {...form.field('show_description')} />
          <Checkbox label="Display last modified date" {...form.field('show_modified')} />
        </div>
      </FormSection>
    </>
  )
}
