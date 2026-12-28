import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { completionForm } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Checkbox, CheckboxGroup, DateTimeField, Form, FormSection, Input, Select, StickyFooter, Submit, TextLink, toast, useForm } from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'

export default function CompletionSettings() {
  const courseId = useNumber('course')
  const settings = useQuery(trpc.courses.completion.queryOptions({ courseId }))
  return (
    <CoursePage title="Course completion" about="Choose what a student has to do before the course counts as finished." query={settings}>
      {(settings) => <Settings key={courseId} courseId={courseId} {...settings} />}
    </CoursePage>
  )
}

function Settings({ courseId, isOn, finished, sections, dropped, values }: { courseId: number } & Answer['courses']['completion']) {
  const navigate = useNavigate()
  const form = useForm(completionForm, trpc.courses.saveCompletion.mutationOptions(), {
    values,
    input: (values) => ({ courseId, ...values }),
    done: ({ changed }) => {
      toast(changed ? 'Course completion saved. Students are being checked again.' : 'Course completion saved.', 'success')
      navigate(`/courses/${courseId}`)
    },
  })
  const { dateOn, gradeOn } = form.values
  return (
    <>
      {!isOn && (
        <Alert tone="warning" className="mb-4">
          Completion tracking is off for this course, so nothing below is checked. <TextLink to={`/courses/${courseId}/settings`}>Turn it on in the settings</TextLink>
        </Alert>
      )}
      {finished > 0 && (
        <Alert className="mb-4">
          {finished === 1 ? '1 student has' : `${finished} students have`} finished this course. When you change something here, everybody is checked again, so that can change.
        </Alert>
      )}
      <Form form={form} className="">
        <FormSection title="General" open>
          <Select
            label="Completion requirements"
            options={{ all: 'Course is complete when ALL conditions are met', any: 'Course is complete when ANY of the conditions are met' }}
            {...form.field('match')}
          />
          <p className="text-sm text-muted">With no condition below, a course is finished when every activity with completion tracking is done.</p>
        </FormSection>

        <FormSection title="Condition: Activity completion" open>
          {dropped && (
            <Alert tone="warning">
              Students cannot do any of the activities chosen before: they are hidden or no longer track completion. This condition is left out until you choose others.
            </Alert>
          )}
          {sections.length === 0 ? (
            <p className="text-muted">No activity in this course has completion tracking. Turn it on in the settings of an activity.</p>
          ) : (
            <>
              {/* One list of numbers, shown under the names of the sections. */}
              {sections.map((section) => (
                <CheckboxGroup key={section.id} label={section.title} options={section.activities} {...form.field('activityIds')} />
              ))}
              <Select
                label="Condition requires"
                options={{ all: 'ALL selected activities to be completed', any: 'ANY selected activity to be completed' }}
                {...form.field('activityMatch')}
              />
            </>
          )}
        </FormSection>

        <FormSection title="Condition: Date" open={values.dateOn}>
          <Checkbox label="Student must stay enrolled until a date" {...form.field('dateOn')} />
          {dateOn && <DateTimeField label="Until" {...form.field('date')} />}
        </FormSection>

        <FormSection title="Condition: Course grade" open={values.gradeOn}>
          <Checkbox label="Student needs a course total" {...form.field('gradeOn')} />
          {gradeOn && (
            <Input type="number" min={0} max={100} step="any" label="At least (%)" description="Only released marks count." inputClass="max-w-32" {...form.field('grade')} />
          )}
        </FormSection>

        <FormSection title="Condition: Manual self completion" open={values.self}>
          <Checkbox label="Student marks the course complete" description="Students get a Course completion page in the course menu, with a button." {...form.field('self')} />
        </FormSection>

        <StickyFooter>
          <div className="flex flex-wrap gap-2">
            <Submit>Save changes</Submit>
            <Button to={`/courses/${courseId}`}>Cancel</Button>
          </div>
        </StickyFooter>
      </Form>
    </>
  )
}
