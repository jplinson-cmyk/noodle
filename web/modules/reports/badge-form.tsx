import { badgeForm, badgePictureMb, badgePictures, type BadgeForm as Fields } from '../../../shared/reports.ts'
import { api } from '../../app/api.ts'
import { Alert, Button, Checkbox, CheckboxGroup, Field, FileField, Form, FormSection, Input, type Option, Select, StickyFooter, Submit, Textarea, useForm } from '../../ui/index.ts'
import { BadgePicture, listOf } from './badge-parts.tsx'

/** Without an id: a new badge. locked: the ways to earn it cannot change now. */
export function BadgeForm({
  id,
  course,
  values,
  choices,
  picture = null,
  locked = false,
  created,
}: {
  id?: number
  course: { id: number } | null
  values: Fields
  choices: Option[]
  picture?: string | null
  locked?: boolean
  created?: (id: number) => void
}) {
  const save = async (form: Fields) => {
    if (id !== undefined) return api.reports.saveBadge.mutate({ id, form })
    created?.((await api.reports.createBadge.mutate({ courseId: course?.id ?? null, form })).id)
  }
  const form = useForm(badgeForm, { mutationFn: save }, { values, saved: 'Saved.', done: (_, now): void => form.reset({ ...now, image: null }) })
  return (
    <Form form={form} className="max-w-4xl">
      <FormSection title="Badge details" open>
        <Input label="Name" required maxLength={120} {...form.field('name')} />
        <Textarea label="Description" required rows={3} maxLength={2000} {...form.field('description')} />
        <Input label="Tags" help="Put a comma between them." maxLength={500} {...form.field('tags')} />
        {picture && <Field label="Current image">{() => <BadgePicture url={picture} className="size-24" />}</Field>}
        <FileField
          label={picture ? 'New image' : 'Image'}
          required={!picture}
          accept={badgePictures.map((ending) => `.${ending}`).join(',')}
          maxMb={badgePictureMb}
          description="A square JPG, PNG or WebP of up to 2 MB."
          {...form.field('image')}
        />
      </FormSection>

      <FormSection title="Ways to earn it" open>
        {locked && <Alert>These cannot be changed while the badge is available, or once somebody has it.</Alert>}
        <Checkbox label={course ? 'A teacher gives it by hand' : 'A site manager gives it by hand'} disabled={locked} {...form.field('manual')} />
        {course && (
          <>
            <Checkbox label="By completing the course" disabled={locked} {...form.field('finish_course')} />
            {choices.length > 0 ? (
              <>
                <CheckboxGroup label="By completing activities" options={choices} disabled={locked} {...form.field('activities')} />
                <Select
                  label="How many of these activities"
                  options={{ all: 'All of them', any: 'Any one of them' }}
                  selectClass="max-w-xs"
                  disabled={locked}
                  {...form.field('needs')}
                />
              </>
            ) : (
              <p className="text-sm text-muted">No activity in this course records completion yet, so none can be chosen here.</p>
            )}
          </>
        )}
      </FormSection>

      <FormSection title="Message">
        <Input label="Subject" maxLength={200} {...form.field('message_subject')} />
        <Textarea
          label="Text"
          rows={4}
          maxLength={5000}
          help="Sent by email with a link to the badge. Without a text, a short standard message is sent."
          {...form.field('message_body')}
        />
      </FormSection>

      <StickyFooter>
        <Submit>{id === undefined ? 'Create badge' : 'Save changes'}</Submit>
        <Button to={listOf(course)}>Cancel</Button>
      </StickyFooter>
    </Form>
  )
}
