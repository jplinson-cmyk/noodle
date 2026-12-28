import { type ReactNode, Suspense, useRef } from 'react'
import { useNavigate } from 'react-router'
import { activityInput } from '../../../shared/course.ts'
import { type Answer, api } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { lazily } from '../../app/module.ts'
import { Alert, type Bound, Button, Checkbox, DateTimeField, Form, FormSection, Input, Loading, MarkdownField, RadioGroup, Select, Submit, useForm } from '../../ui/index.ts'
import { screensOf } from './parts.tsx'
import { Restrictions } from './restrictions.tsx'

type FormPage = Answer['content']['newForm']

/** The fields every activity shares, with the settings of its type among them. header: what stands above it. */
export function ActivityForm({ page, activityId, header }: { page: FormPage; activityId: number | null; header: ReactNode }) {
  const { type, course, values, dateLabels, completion } = page
  const navigate = useNavigate()
  useFrame({ courseId: course.id, activityId, canEdit: true })
  const onCourse = `/courses/${course.id}`
  const back = activityId === null || type.showsInline ? onCourse : `/activities/${activityId}`

  const display = useRef(false)
  const form = useForm(
    activityInput,
    {
      mutationFn: (input: typeof values) =>
        activityId === null ? api.content.create.mutate({ courseId: course.id, type: type.key, ...input }) : api.content.change.mutate({ activityId, ...input }),
    },
    { values, done: ({ id }) => navigate(display.current ? `/activities/${id}` : `${onCourse}#activity-${id}`) },
  )
  const intro = form.field('intro') as Bound<string | null>

  const settings = screensOf(type.key)?.settings
  const Settings = settings && lazily(settings)
  const dates = (
    <div className="space-y-6">
      <DateTimeField label={dateLabels.opens_at} {...form.field('opens_at')} />
      <DateTimeField label={dateLabels.due_at} {...form.field('due_at')} />
      <DateTimeField label={dateLabels.closes_at} {...form.field('closes_at')} />
    </div>
  )

  return (
    <>
      {header}
      <Form form={form} className="">
        <FormSection title="General" open>
          <div className="space-y-6">
            {page.needsName ? (
              <>
                <Input label="Name" maxLength={200} required {...form.field('title')} />
                {!page.isSubsection && (
                  <>
                    <MarkdownField label="Description" {...intro} />
                    <Checkbox label="Show the description on the course page" {...form.field('show_description')} />
                  </>
                )}
              </>
            ) : (
              <>
                <MarkdownField label="Text" {...intro} />
                <Input label="Title in course index" description="Leave it empty to use the first words of the text." maxLength={200} {...form.field('title')} />
              </>
            )}
          </div>
        </FormSection>

        {!page.isSubsection && !page.placesDates && (
          <FormSection title="Dates" open={Boolean(values.opens_at || values.due_at || values.closes_at)}>
            {dates}
          </FormSection>
        )}
        {Settings && (
          <Suspense fallback={<Loading />}>
            <Settings form={form.part('settings')} courseId={course.id} activityId={activityId} />
          </Suspense>
        )}

        <FormSection title="Common settings">
          <div className="space-y-6">
            <Select
              label="Availability"
              options={{ true: 'Show on the course page', false: 'Hide from students' }}
              {...form.field('is_visible')}
              value={String(form.values.is_visible)}
              onChange={(value) => form.set('is_visible', value === 'true')}
            />
            <Select label="Section" options={page.sections} {...form.field('section_id')} />
            {page.groupModes && <Select label="Group mode" options={page.groupModes} {...form.field('group_mode')} />}
            {!page.isSubsection && page.groupings.length > 0 && (
              <Select label="Grouping" description="Only the groups in it work in this activity." empty="All groups" options={page.groupings} {...form.field('grouping_id')} />
            )}
          </div>
        </FormSection>

        <FormSection title="Restrict access" open={(values.availability?.conditions.length ?? 0) > 0}>
          <Restrictions form={form.part('availability')} choices={page.restrictions} problem={form.errors.availability} />
        </FormSection>

        {completion && (
          <FormSection title="Activity completion" open>
            <div className="space-y-6">
              {completion.finished > 0 && (
                <Alert tone="warning">
                  {completion.finished === 1 ? '1 student has' : `${completion.finished} students have`} finished this. If you change the rule, who is done is worked out again.
                </Alert>
              )}
              <RadioGroup label="Students finish this activity when they" options={completion.rules} {...form.field('completion_rule')} />
              <DateTimeField label="Set a reminder in the timeline" {...form.field('expected_completion_at')} />
            </div>
          </FormSection>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          {/* Enter presses the first one. */}
          <Submit onClick={() => (display.current = false)}>Save and return to course</Submit>
          {!type.showsInline && <Submit onClick={() => (display.current = true)}>Save and display</Submit>}
          <Button to={back}>Cancel</Button>
        </div>
      </Form>
    </>
  )
}
