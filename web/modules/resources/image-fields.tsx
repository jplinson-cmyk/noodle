import { type BoundForm, FileField, Input } from '../../ui/index.ts'

/** One new picture for the end of a Markdown text: the fields image and image_alt of the form. */
export const ImageFields = ({ form }: { form: BoundForm }) => (
  <fieldset className="space-y-4">
    <legend className="font-medium">Add an image (optional)</legend>
    <p className="text-sm text-muted">It goes at the end of the text when you save. You can then move it by editing the text.</p>
    <FileField label="Image" accept="image/png,image/jpeg,image/gif,image/webp" {...form.field('image')} />
    <Input label="Describe the image for people who cannot see it" maxLength={300} {...form.field('image_alt')} />
  </fieldset>
)
